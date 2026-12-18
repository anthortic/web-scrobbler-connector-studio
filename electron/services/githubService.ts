import type { ConnectorIssue, CreatePrResult , PrFeedbackSummary, PrCategoryLabel, PrVersionLabel, ApplyPrLabelsResult } from '../../shared/types';

const UPSTREAM_OWNER = 'web-scrobbler';
const UPSTREAM_REPO = 'web-scrobbler';
const API_BASE = 'https://api.github.com';

interface GithubIssueRaw {
  id: number;
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  pull_request?: unknown;
  labels: Array<string | { name?: string }>;
  user?: { login?: string } | null;
}

function buildHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'web-scrobbler-connector-studio/1.0',
  };
  if (token?.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

const IGNORED_DOMAINS = [
  'github.com',
  'githubusercontent.com',
  'web-scrobbler.com',
  'last.fm',
  'libre.fm',
  'listenbrainz.org',
  'imgur.com',
  'giphy.com',
];

const IGNORED_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|ico|pdf|zip|mp4|mov)(\?.*)?$/i;

export function extractAllTargetUrls(title: string, body: string): string[] {
  const combined = `${title}\n${body}`;
  const found: string[] = [];
  const seen = new Set<string>();

  const addUnique = (urlStr: string) => {
    const norm = urlStr.replace(/\/+$/, '');
    if (!seen.has(norm)) {
      seen.add(norm);
      found.push(urlStr);
    }
  };

  const urlRegex = /https?:\/\/[^\s<>"'`)\]]+/gi;
  const matches = combined.match(urlRegex) || [];

  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?]+$/, '');
    try {
      const parsed = new URL(cleaned);
      const host = parsed.hostname.toLowerCase();
      if (IGNORED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) continue;
      if (IGNORED_EXTENSIONS.test(parsed.pathname)) continue;
      addUnique(parsed.toString());
    } catch {
      // ignore malformed URL
    }
  }

  const domainRegex =
    /\b((?:[a-z0-9-]+\.)+(?:com|org|net|fm|io|tv|radio|co|uk|de|fr|nl|pl|cz|br|jp|ru|audio|music|stream|live|me|app)(?:\/[^\s<>"'`)\]]*)?)\b/gi;
  const domainMatches = combined.match(domainRegex) || [];
  for (const rawDomain of domainMatches) {
    const cleaned = rawDomain.replace(/[.,;:!?]+$/, '');
    const lower = cleaned.toLowerCase();
    if (IGNORED_DOMAINS.some((d) => lower.includes(d))) continue;
    if (IGNORED_EXTENSIONS.test(lower)) continue;
    addUnique(`https://${cleaned}`);
  }

  return found;
}

export function extractTargetUrl(title: string, body: string): string | null {
  return extractAllTargetUrls(title, body)[0] ?? null;
}

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const parts = linkHeader.split(',');
  for (const part of parts) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match?.[1]) return match[1];
  }
  return null;
}

export async function fetchConnectorRequestIssues(token: string): Promise<ConnectorIssue[]> {
  const results: ConnectorIssue[] = [];
  let nextUrl: string | null =
    `${API_BASE}/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/issues` +
    `?state=open&labels=connector,request&sort=created&direction=desc&per_page=100`;

  let pageGuard = 0;
  while (nextUrl && pageGuard < 20) {
    pageGuard += 1;
    const res = await fetch(nextUrl, { headers: buildHeaders(token) });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`GitHub API error (${res.status}): ${errText}`);
    }

    const batch = (await res.json()) as GithubIssueRaw[];
    for (const item of batch) {
      if (item.pull_request) continue;

      const body = item.body ?? '';
      const urls = extractAllTargetUrls(item.title, body);
      results.push({
        id: item.id,
        number: item.number,
        title: item.title,
        body,
        htmlUrl: item.html_url,
        createdAt: item.created_at,
        updatedAt: item.updated_at,
        labels: item.labels
          .map((l) => (typeof l === 'string' ? l : l.name || ''))
          .filter(Boolean),
        extractedUrl: urls[0] ?? null,
        extractedUrls: urls,
        userLogin: item.user?.login ?? 'unknown',
      });
    }

    nextUrl = parseNextLink(res.headers.get('link'));
  }

  results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return results;
}

export async function getAuthenticatedGithubUser(token: string): Promise<string> {
  if (!token.trim()) {
    throw new Error('GitHub Personal Access Token is required.');
  }
  const res = await fetch(`${API_BASE}/user`, { headers: buildHeaders(token) });
  if (!res.ok) {
    throw new Error(`Failed to authenticate GitHub PAT (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { login: string };
  return data.login;
}

export async function getUpstreamDefaultBranch(token?: string): Promise<string> {
  const res = await fetch(`${API_BASE}/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}`, {
    headers: buildHeaders(token),
  });
  if (!res.ok) return 'master';
  const data = (await res.json()) as { default_branch?: string };
  return data.default_branch || 'master';
}

export async function ensureUserFork(
  token: string,
  createIfMissing: boolean
): Promise<{ forkOwner: string; forkCloneUrl: string; created: boolean }> {
  const login = await getAuthenticatedGithubUser(token);
  const checkRes = await fetch(`${API_BASE}/repos/${login}/${UPSTREAM_REPO}`, {
    headers: buildHeaders(token),
  });

  if (checkRes.ok) {
    const repo = (await checkRes.json()) as { clone_url: string };
    return { forkOwner: login, forkCloneUrl: repo.clone_url, created: false };
  }

  if (!createIfMissing) {
    throw new Error(`Fork ${login}/${UPSTREAM_REPO} does not exist yet.`);
  }

  const forkRes = await fetch(`${API_BASE}/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/forks`, {
    method: 'POST',
    headers: {
      ...buildHeaders(token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ default_branch_only: false }),
  });

  if (!forkRes.ok) {
    throw new Error(`Failed to create GitHub fork (${forkRes.status}): ${await forkRes.text()}`);
  }

  const forked = (await forkRes.json()) as { clone_url: string };
  await new Promise((r) => setTimeout(r, 2500));
  return { forkOwner: login, forkCloneUrl: forked.clone_url, created: true };
}

export async function openPullRequest(params: {
  token: string;
  forkOwner: string;
  branchName: string;
  baseBranch: string;
  title: string;
  body: string;
  mode?: 'new' | 'update';
}): Promise<CreatePrResult> {
  const headRef = `${params.forkOwner}:${params.branchName}`;
  const res = await fetch(`${API_BASE}/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/pulls`, {
    method: 'POST',
    headers: {
      ...buildHeaders(params.token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      title: params.title,
      body: params.body,
      head: headRef,
      base: params.baseBranch,
      maintainer_can_modify: true,
    }),
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Failed to open Pull Request (${res.status}): ${errBody}`);
  }

  const pr = (await res.json()) as { html_url: string; number: number };

  // Best-effort: apply required web-scrobbler labels (succeeds for maintainers; silently ignored on 403 for external fork PRs)
  try {
    await fetch(
      `${API_BASE}/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/issues/${pr.number}/labels`,
      {
        method: 'POST',
        headers: {
          ...buildHeaders(params.token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          labels:
            params.mode === 'update'
              ? ['patch-change', 'fixed-connector']
              : ['minor-change', 'new-connector'],
        }),
      }
    );
  } catch {
    // External contributors do not have label permissions on upstream
  }

  return {
    prUrl: pr.html_url,
    prNumber: pr.number,
    headRef,
    baseRef: params.baseBranch,
  };
}

export async function fetchPullRequestFeedback(
  token: string,
  prNumber: number
): Promise<PrFeedbackSummary> {
  const headers = buildHeaders(token);
  const base = `${API_BASE}/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}`;

  const prRes = await fetch(`${base}/pulls/${prNumber}`, { headers });
  if (!prRes.ok) {
    throw new Error(`Failed to fetch PR #${prNumber} (${prRes.status}): ${await prRes.text()}`);
  }
  const pr = (await prRes.json()) as {
    number: number;
    title: string;
    state: string;
    merged?: boolean;
    draft?: boolean;
    mergeable_state?: string | null;
    html_url: string;
    updated_at: string;
    head?: { sha?: string };
    labels?: Array<{ name?: string }>;
  };

  const headSha = pr.head?.sha || '';

  const [reviewsRes, inlineRes, commentsRes, checksRes] = await Promise.allSettled([
    fetch(`${base}/pulls/${prNumber}/reviews?per_page=100`, { headers }),
    fetch(`${base}/pulls/${prNumber}/comments?per_page=100`, { headers }),
    fetch(`${base}/issues/${prNumber}/comments?per_page=100`, { headers }),
    headSha
      ? fetch(`${base}/commits/${headSha}/check-runs?per_page=100`, { headers })
      : Promise.resolve(null),
  ]);

  const reviews: PrFeedbackSummary['reviews'] = [];
  if (reviewsRes.status === 'fulfilled' && reviewsRes.value.ok) {
    const rawReviews = (await reviewsRes.value.json()) as Array<{
      user?: { login?: string } | null;
      state?: string;
      body?: string | null;
      submitted_at?: string;
    }>;
    for (const r of rawReviews) {
      const body = (r.body || '').trim();
      const state = r.state || 'COMMENTED';
      if (!body && state !== 'CHANGES_REQUESTED' && state !== 'APPROVED') continue;
      reviews.push({
        author: r.user?.login || 'unknown',
        state,
        body,
        submittedAt: r.submitted_at || '',
      });
    }
  }

  const inlineComments: PrFeedbackSummary['inlineComments'] = [];
  if (inlineRes.status === 'fulfilled' && inlineRes.value.ok) {
    const rawInline = (await inlineRes.value.json()) as Array<{
      user?: { login?: string } | null;
      path?: string;
      line?: number | null;
      original_line?: number | null;
      body?: string | null;
      diff_hunk?: string | null;
      created_at?: string;
    }>;
    for (const c of rawInline) {
      const hunkLines = (c.diff_hunk || '').split('\n');
      inlineComments.push({
        author: c.user?.login || 'unknown',
        path: c.path || '',
        line: c.line ?? c.original_line ?? null,
        body: (c.body || '').trim(),
        diffHunk: hunkLines.slice(-8).join('\n'),
        createdAt: c.created_at || '',
      });
    }
  }

  const issueComments: PrFeedbackSummary['issueComments'] = [];
  if (commentsRes.status === 'fulfilled' && commentsRes.value.ok) {
    const rawComments = (await commentsRes.value.json()) as Array<{
      user?: { login?: string } | null;
      body?: string | null;
      created_at?: string;
    }>;
    for (const c of rawComments) {
      const body = (c.body || '').trim();
      if (!body) continue;
      issueComments.push({
        author: c.user?.login || 'unknown',
        body,
        createdAt: c.created_at || '',
      });
    }
  }

  const checks: PrFeedbackSummary['checks'] = [];
  if (checksRes.status === 'fulfilled' && checksRes.value && checksRes.value.ok) {
    const rawChecks = (await checksRes.value.json()) as {
      check_runs?: Array<{
        name?: string;
        status?: string;
        conclusion?: string | null;
        html_url?: string | null;
        output?: { title?: string | null; summary?: string | null };
      }>;
    };
    for (const cr of rawChecks.check_runs || []) {
      checks.push({
        name: cr.name || 'check',
        status: cr.status || 'unknown',
        conclusion: cr.conclusion ?? null,
        title: cr.output?.title ?? null,
        summary: cr.output?.summary ? cr.output.summary.slice(0, 800) : null,
        htmlUrl: cr.html_url ?? null,
      });
    }
  }

  return {
    prNumber: pr.number,
    title: pr.title,
    state: pr.state,
    merged: Boolean(pr.merged),
    draft: Boolean(pr.draft),
    mergeableState: pr.mergeable_state ?? null,
    htmlUrl: pr.html_url,
    headSha,
    labels: (pr.labels || []).map((l) => l.name || '').filter(Boolean),
    updatedAt: pr.updated_at,
    fetchedAt: new Date().toISOString(),
    checks,
    reviews,
    inlineComments,
    issueComments,
  };
}

const ALL_CATEGORY_LABELS = new Set<string>([
  'new-feature',
  'core-fix',
  'new-connector',
  'fixed-connector',
  'updated',
  'maintenance',
]);

const ALL_VERSION_LABELS = new Set<string>([
  'major-change',
  'minor-change',
  'patch-change',
]);

export function inferRequiredPrLabels(
  branchName: string,
  title: string
): { categoryLabel: PrCategoryLabel; versionLabel: PrVersionLabel } {
  const isUpdate =
    /^fix\//i.test(branchName) || /^(update|fix)\b/i.test(title.trim());
  if (isUpdate) {
    return { categoryLabel: 'fixed-connector', versionLabel: 'patch-change' };
  }
  return { categoryLabel: 'new-connector', versionLabel: 'minor-change' };
}

export async function applyRequiredPrLabels(
  token: string,
  prNumber: number,
  params: { categoryLabel: PrCategoryLabel; versionLabel: PrVersionLabel }
): Promise<ApplyPrLabelsResult> {
  const headers = buildHeaders(token);
  const url = `${API_BASE}/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/issues/${prNumber}/labels`;

  // Preserve any unrelated labels while guaranteeing strictly 1 category + 1 version label
  let otherLabels: string[] = [];
  try {
    const getRes = await fetch(url, { headers });
    if (getRes.ok) {
      const existing = (await getRes.json()) as Array<{ name?: string }>;
      otherLabels = existing
        .map((l) => l.name || '')
        .filter((name) => name && !ALL_CATEGORY_LABELS.has(name) && !ALL_VERSION_LABELS.has(name));
    }
  } catch {
    // proceed with target labels
  }

  const finalLabels = Array.from(
    new Set([...otherLabels, params.categoryLabel, params.versionLabel])
  );

  const putRes = await fetch(url, {
    method: 'PUT',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ labels: finalLabels }),
  });

  if (putRes.status === 403 || putRes.status === 404) {
    return {
      applied: false,
      permissionDenied: true,
      labels: finalLabels,
      message:
        `GitHub returned ${putRes.status} (only web-scrobbler maintainers with Triage/Write access can set PR labels). ` +
        `A maintainer will apply "${params.categoryLabel}" + "${params.versionLabel}" during review.`,
    };
  }

  if (!putRes.ok) {
    throw new Error(`Failed to set PR #${prNumber} labels (${putRes.status}): ${await putRes.text()}`);
  }

  return {
    applied: true,
    labels: finalLabels,
    message: `Applied required labels to PR #${prNumber}: ${params.categoryLabel}, ${params.versionLabel}`,
  };
}
