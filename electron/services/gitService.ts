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

async function ensureRepoNodeModules(repoDir: string): Promise<void> {
  const prettierBin = path.join(
    repoDir,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'prettier.cmd' : 'prettier'
  );
  if (await pathExists(prettierBin)) return;

  const pm = (await pathExists(path.join(repoDir, 'pnpm-lock.yaml'))) ? 'pnpm' : 'npm';
  await execFileAsync(pm, ['install'], {
    cwd: repoDir,
    shell: process.platform === 'win32',
    maxBuffer: 20 * 1024 * 1024,
  });
}

export async function formatConnectorFiles(repoDir: string, files: string[]): Promise<void> {
  const existingFiles: string[] = [];
  for (const rel of files) {
    if (await pathExists(path.join(repoDir, rel))) {
      existingFiles.push(rel);
    }
  }
  if (existingFiles.length === 0) return;

  const opts = {
    cwd: repoDir,
    shell: process.platform === 'win32',
    maxBuffer: 10 * 1024 * 1024,
  };

  const localPrettier = path.join(
    repoDir,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'prettier.cmd' : 'prettier'
  );
  const localEslint = path.join(
    repoDir,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'eslint.cmd' : 'eslint'
  );

  const hasLocalPrettier = await pathExists(localPrettier);
  const hasLocalEslint = await pathExists(localEslint);

  const runPrettier = async (mode: '--write' | '--check') => {
    if (hasLocalPrettier) {
      await execFileAsync(localPrettier, [mode, ...existingFiles], opts);
    } else {
      await execFileAsync('npx', ['--yes', 'prettier', mode, ...existingFiles], opts);
    }
  };

  // 1. Format with Prettier (repo's exact Prettier if installed, else npx fallback)
  await runPrettier('--write');

  // 2. Run ESLint autofix if available, then re-run Prettier so formatting stays canonical
  if (hasLocalEslint) {
    try {
      await execFileAsync(localEslint, ['--fix', ...existingFiles], opts);
      await runPrettier('--write');
    } catch {
      // Non-fatal here; pre-commit / CI lint will surface unfixable ESLint issues
    }
  }

  // 3. Hard verification gate: guarantee prettier --check passes before committing
  try {
    await runPrettier('--check');
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    throw new Error(
      'Prettier check still failed after formatting: ' +
        sanitizeError(e.stderr || e.stdout || e.message || String(err))
    );
  }
}

export async function formatCommitAndPushBranch(params: {
  repoDir: string;
  githubToken: string;
  forkOwner: string;
  branchName: string;
  connectorRelPath: string;
}): Promise<{ pushed: boolean; message: string }> {
  const status = await getRepoStatus(params.repoDir);
  if (!status.exists) {
    throw new Error('Local web-scrobbler repository is not cloned.');
  }

  if (status.currentBranch !== params.branchName) {
    if (!status.isClean) {
      throw new Error(
        `Cannot switch to "${params.branchName}" while "${status.currentBranch}" has uncommitted changes. Commit or discard them first.`
      );
    }
    await runGit(['checkout', params.branchName], params.repoDir);
  }

  await formatConnectorFiles(params.repoDir, [
    params.connectorRelPath,
    'src/core/connectors.ts',
  ]);

  const { stdout: porcelain } = await runGit(['status', '--porcelain'], params.repoDir);
  if (!porcelain.trim()) {
    return {
      pushed: false,
      message: 'Files already pass Prettier formatting — no new commit needed.',
    };
  }

  const filesToAdd: string[] = [];
  if (await pathExists(path.join(params.repoDir, params.connectorRelPath))) {
    filesToAdd.push(params.connectorRelPath);
  }
  const { stdout: coreDiff } = await runGit(
    ['status', '--porcelain', '--', 'src/core/connectors.ts'],
    params.repoDir
  );
  if (coreDiff.trim()) {
    filesToAdd.push('src/core/connectors.ts');
  }

  if (filesToAdd.length === 0) {
    return {
      pushed: false,
      message: 'No connector or registry formatting changes to commit.',
    };
  }

  await runGit(['add', ...filesToAdd], params.repoDir);
  await runGit(['commit', '-m', 'Apply Prettier formatting'], params.repoDir);
  await pushBranchToFork({
    repoDir: params.repoDir,
    githubToken: params.githubToken,
    forkOwner: params.forkOwner,
    branchName: params.branchName,
  });

  return {
    pushed: true,
    message: `Formatted, committed, and pushed to ${params.branchName} — GitHub CI will re-run automatically.`,
  };
}

async function runLocalCiPreflight(repoDir: string, filesToCheck: string[]): Promise<void> {
  await ensureRepoNodeModules(repoDir);
  const opts = {
    cwd: repoDir,
    shell: process.platform === 'win32',
    maxBuffer: 10 * 1024 * 1024,
  };

  try {
    await execFileAsync('npx', ['--no-install', 'prettier', '--check', ...filesToCheck], opts);
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    throw new Error(
      sanitizeError(`Pre-flight lint:prettier failed: ${e.stderr || e.stdout || e.message}`)
    );
  }

  try {
    await execFileAsync('npx', ['--no-install', 'eslint', ...filesToCheck], opts);
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    throw new Error(
      sanitizeError(`Pre-flight ESLint failed: ${e.stdout || e.stderr || e.message}`)
    );
  }

  const testFile = path.join(repoDir, 'tests/background/connectors.test.ts');
  if (await pathExists(testFile)) {
    try {
      await execFileAsync(
        'npx',
        ['--no-install', 'vitest', 'run', 'tests/background/connectors.test.ts'],
        opts
      );
    } catch (err: unknown) {
      const e = err as { stderr?: string; stdout?: string; message?: string };
      throw new Error(
        sanitizeError(`Pre-flight connectors.test.ts failed: ${e.stdout || e.stderr || e.message}`)
      );
    }
  }
}

export async function stashDraftForBranch(repoDir: string, branchName: string): Promise<boolean> {
  const status = await getRepoStatus(repoDir);
  if (status.isClean) return false;
  const tag = `ws-studio-draft:${branchName}`;
  await runGit(['stash', 'push', '-u', '-m', tag], repoDir);
  return true;
}

export async function popDraftStashForBranch(repoDir: string, branchName: string): Promise<boolean> {
  const tag = `ws-studio-draft:${branchName}`;
  try {
    const { stdout } = await runGit(['stash', 'list'], repoDir);
    const lines = stdout ? stdout.split('\n') : [];
    const matchLine = lines.find((line) => line.includes(tag));
    if (!matchLine) return false;
    const refMatch = matchLine.match(/^(stash@\{\d+\})/);
    if (!refMatch?.[1]) return false;
    await runGit(['stash', 'pop', refMatch[1]], repoDir);
    return true;
  } catch {
    return false;
  }
}

async function verifyAddedConnectorsExist(repoDir: string): Promise<void> {
  const { stdout: diffText } = await runGit(['diff', '--', 'src/core/connectors.ts'], repoDir);
  const jsLineRe = /^\+[^+].*\bjs:\s*['"]([^'"]+)['"]/;
  const missing: string[] = [];

  for (const line of diffText.split('\n')) {
    const m = line.match(jsLineRe);
    if (!m?.[1]) continue;
    const jsEntry = m[1];
    const tsFile = jsEntry.replace(/\.js$/, '.ts');
    const fullTsPath = path.join(repoDir, 'src/connectors', tsFile);
    if (!(await pathExists(fullTsPath))) {
      missing.push(`${jsEntry} (expected src/connectors/${tsFile})`);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Aborting commit — src/core/connectors.ts references missing connector file(s): ${missing.join(', ')}. ` +
        `Remove the stray entry from src/core/connectors.ts before committing.`
    );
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
  const status = await getRepoStatus(repoDir);

  // Isolate uncommitted drafts on the current branch so they never leak into another PR branch
  if (status.currentBranch && status.currentBranch !== branchName && !status.isClean) {
    await stashDraftForBranch(repoDir, status.currentBranch);
  }

  const defaultBranch = await detectDefaultBranch(repoDir);
  const { stdout: existingBranches } = await runGit(['branch', '--list', branchName], repoDir);

  if (existingBranches.trim()) {
    if (status.currentBranch !== branchName) {
      await runGit(['checkout', branchName], repoDir);
      await popDraftStashForBranch(repoDir, branchName);
    }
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
  const registryDiff = await getGitDiff(params.repoDir, 'src/core/connectors.ts').catch(() => '');
  const registryModified = Boolean(registryDiff.trim());

  const filesToStage = registryModified
    ? [params.connectorRelPath, 'src/core/connectors.ts']
    : [params.connectorRelPath];

  if (registryModified) {
    await verifyAddedConnectorsExist(params.repoDir);
  }

  await formatConnectorFiles(params.repoDir, filesToStage);
  await runLocalCiPreflight(params.repoDir, filesToStage);

  await runGit(['add', ...filesToStage], params.repoDir);
  try {
    await runGit(['commit', '-m', params.commitMessage], params.repoDir);
  } catch (err: unknown) {
    const msg = (err as Error).message;
    if (/Author identity unknown|Please tell me who you are/i.test(msg)) {
      throw new Error(
        'Git author identity is not configured on this machine. Run these two commands in your terminal, then click Stage & Commit again:\n' +
          '  git config --global user.name "Your Name"\n' +
          '  git config --global user.email "you@example.com"'
      );
    }
    throw err;
  }
  const { stdout: sha } = await runGit(['rev-parse', '--short', 'HEAD'], params.repoDir);
  return sha;
}

export async function getFileAtUpstream(repoDir: string, relPath: string): Promise<string | null> {
  const defaultBranch = await detectDefaultBranch(repoDir);
  try {
    const { stdout } = await runGit(['show', `upstream/${defaultBranch}:${relPath}`], repoDir);
    return stdout ? stdout + '\n' : null;
  } catch {
    return null;
  }
}

export async function getConnectorDiffAgainstUpstream(
  repoDir: string,
  relPath: string
): Promise<string> {
  const defaultBranch = await detectDefaultBranch(repoDir);
  try {
    const { stdout } = await runGit(['diff', `upstream/${defaultBranch}`, '--', relPath], repoDir);
    return stdout;
  } catch {
    return getGitDiff(repoDir, relPath).catch(() => '');
  }
}

export async function revertConnectorFilesToUpstream(
  repoDir: string,
  connectorRelPath: string
): Promise<void> {
  const defaultBranch = await detectDefaultBranch(repoDir);
  await runGit(
    ['checkout', `upstream/${defaultBranch}`, '--', connectorRelPath, 'src/core/connectors.ts'],
    repoDir
  );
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
