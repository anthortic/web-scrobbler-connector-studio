import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { RepoStatus } from '../../shared/types';
import { ensureUserFork, getUpstreamDefaultBranch } from './githubService';

const execFileAsync = promisify(execFile);
const UPSTREAM_GIT_URL = 'https://github.com/web-scrobbler/web-scrobbler.git';

function sanitizeError(msg: string, secret?: string): string {
  const clean = msg.replace(/\x1b\[[0-9;]*m/g, '');
  if (!secret) return clean;
  return clean.split(secret).join('***REDACTED***');
}

export async function formatConnectorFiles(repoDir: string, files: string[]): Promise<void> {
  const opts = {
    cwd: repoDir,
    shell: process.platform === 'win32',
    maxBuffer: 10 * 1024 * 1024,
  };
  try {
    await execFileAsync('npx', ['--no-install', 'prettier', '--write', ...files], opts);
  } catch {
    // Ignore if node_modules / prettier not installed yet
  }
  try {
    await execFileAsync('npx', ['--no-install', 'eslint', '--fix', ...files], opts);
  } catch {
    // Non-fatal; Husky pre-commit will still report any unfixable ESLint errors
  }
}

export async function runGit(
  args: string[],
  cwd: string,
  secretToRedact?: string
): Promise<{ stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync('git', args, {
      cwd,
      maxBuffer: 10 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
      },
    });
    return {
      stdout: res.stdout.trim(),
      stderr: res.stderr.trim(),
    };
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const detail = e.stderr || e.stdout || e.message || String(err);
    throw new Error(sanitizeError(`git ${args[0]} failed: ${detail}`, secretToRedact));
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function tryGetRemote(repoDir: string, name: string): Promise<string | null> {
  try {
    const { stdout } = await runGit(['remote', 'get-url', name], repoDir);
    return stdout || null;
  } catch {
    return null;
  }
}

function parseGithubOwner(url: string | null): string | null {
  if (!url) return null;
  const match = url.match(/github\.com[:/]([^/]+)\/[^/]+?(?:\.git)?$/i);
  return match?.[1] ?? null;
}

export async function detectDefaultBranch(repoDir: string): Promise<string> {
  try {
    const { stdout } = await runGit(['symbolic-ref', 'refs/remotes/upstream/HEAD'], repoDir);
    return stdout.replace('refs/remotes/upstream/', '').trim() || 'master';
  } catch {
    try {
      const { stdout } = await runGit(['branch', '--list', 'master', 'main'], repoDir);
      if (stdout.includes('master')) return 'master';
      if (stdout.includes('main')) return 'main';
    } catch {
      // fall through
    }
    return 'master';
  }
}

export async function getRepoStatus(repoDir: string): Promise<RepoStatus> {
  const gitDirExists = await pathExists(path.join(repoDir, '.git'));
  if (!gitDirExists) {
    return {
      exists: false,
      isClean: true,
      currentBranch: '',
      defaultBranch: 'master',
      upstreamUrl: null,
      originUrl: null,
      forkOwner: null,
      dirtyFiles: [],
    };
  }

  const [{ stdout: branch }, { stdout: porcelain }, upstreamUrl, originUrl, defaultBranch] =
    await Promise.all([
      runGit(['rev-parse', '--abbrev-ref', 'HEAD'], repoDir),
      runGit(['status', '--porcelain'], repoDir),
      tryGetRemote(repoDir, 'upstream'),
      tryGetRemote(repoDir, 'origin'),
      detectDefaultBranch(repoDir),
    ]);

  const dirtyFiles = porcelain
    ? porcelain
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : [];

  const originOwner = parseGithubOwner(originUrl);
  const forkOwner =
    originOwner && originOwner.toLowerCase() !== 'web-scrobbler' ? originOwner : null;

  return {
    exists: true,
    isClean: dirtyFiles.length === 0,
    currentBranch: branch,
    defaultBranch,
    upstreamUrl,
    originUrl,
    forkOwner,
    dirtyFiles,
  };
}

export async function cloneOrSyncRepo(params: {
  repoDir: string;
  githubToken: string;
  autoCreateFork: boolean;
}): Promise<{ status: RepoStatus; log: string[] }> {
  const { repoDir, githubToken, autoCreateFork } = params;
  const log: string[] = [];

  const gitDirExists = await pathExists(path.join(repoDir, '.git'));

  if (!gitDirExists) {
    await fs.mkdir(path.dirname(repoDir), { recursive: true });
    log.push(`Cloning ${UPSTREAM_GIT_URL} into ${repoDir}...`);
    await runGit(['clone', UPSTREAM_GIT_URL, repoDir], path.dirname(repoDir));
    await runGit(['remote', 'rename', 'origin', 'upstream'], repoDir);
    log.push('Configured upstream remote -> web-scrobbler/web-scrobbler.');
  } else {
    const upstream = await tryGetRemote(repoDir, 'upstream');
    if (!upstream) {
      await runGit(['remote', 'add', 'upstream', UPSTREAM_GIT_URL], repoDir);
      log.push('Added missing upstream remote.');
    }
    log.push('Fetching upstream...');
    await runGit(['fetch', 'upstream', '--prune'], repoDir);
  }

  if (githubToken.trim()) {
    try {
      const fork = await ensureUserFork(githubToken, autoCreateFork);
      const currentOrigin = await tryGetRemote(repoDir, 'origin');
      if (!currentOrigin) {
        await runGit(['remote', 'add', 'origin', fork.forkCloneUrl], repoDir);
      } else if (currentOrigin !== fork.forkCloneUrl) {
        await runGit(['remote', 'set-url', 'origin', fork.forkCloneUrl], repoDir);
      }
      log.push(
        fork.created
          ? `Created GitHub fork and linked origin -> ${fork.forkOwner}/web-scrobbler.`
          : `Linked fork origin -> ${fork.forkOwner}/web-scrobbler.`
      );
    } catch (err: unknown) {
      log.push(`Fork setup note: ${(err as Error).message}`);
    }
  } else {
    log.push('No GitHub PAT configured yet — skipping automatic fork remote configuration.');
  }

  const defaultBranch = await getUpstreamDefaultBranch(githubToken).catch(() =>
    detectDefaultBranch(repoDir)
  );

  const statusBeforeSync = await getRepoStatus(repoDir);
  if (statusBeforeSync.isClean) {
    await runGit(['checkout', defaultBranch], repoDir);
    await runGit(['merge', '--ff-only', `upstream/${defaultBranch}`], repoDir);
    log.push(`Fast-forwarded ${defaultBranch} to upstream/${defaultBranch}.`);
  } else {
    log.push(
      `Working tree has ${statusBeforeSync.dirtyFiles.length} uncommitted change(s); skipped automatic checkout/merge.`
    );
  }

  const finalStatus = await getRepoStatus(repoDir);
  return { status: finalStatus, log };
}

export async function createOrCheckoutFeatureBranch(
  repoDir: string,
  branchName: string
): Promise<void> {
  const defaultBranch = await detectDefaultBranch(repoDir);
  const { stdout: existingBranches } = await runGit(['branch', '--list', branchName], repoDir);

  if (existingBranches.trim()) {
    await runGit(['checkout', branchName], repoDir);
    return;
  }

  try {
    await runGit(['checkout', '-b', branchName, `upstream/${defaultBranch}`], repoDir);
  } catch {
    await runGit(['checkout', '-b', branchName], repoDir);
  }
}

export async function getGitDiff(repoDir: string, filePath?: string): Promise<string> {
  const args = ['diff'];
  if (filePath) args.push('--', filePath);
  const { stdout } = await runGit(args, repoDir);
  return stdout;
}

export async function stageAndCommitConnector(params: {
  repoDir: string;
  connectorRelPath: string;
  commitMessage: string;
}): Promise<string> {
  await formatConnectorFiles(params.repoDir, [
    params.connectorRelPath,
    'src/core/connectors.ts',
  ]);
  await runGit(['add', params.connectorRelPath, 'src/core/connectors.ts'], params.repoDir);
  await runGit(['commit', '-m', params.commitMessage], params.repoDir);
  const { stdout: sha } = await runGit(['rev-parse', '--short', 'HEAD'], params.repoDir);
  return sha;
}

export async function pushBranchToFork(params: {
  repoDir: string;
  githubToken: string;
  forkOwner: string;
  branchName: string;
}): Promise<void> {
  const authUrl = `https://x-access-token:${encodeURIComponent(params.githubToken)}@github.com/${params.forkOwner}/web-scrobbler.git`;
  await runGit(
    [
      '-c',
      'credential.helper=',
      'push',
      '--force-with-lease',
      authUrl,
      `refs/heads/${params.branchName}:refs/heads/${params.branchName}`,
    ],
    params.repoDir,
    params.githubToken
  );
}
