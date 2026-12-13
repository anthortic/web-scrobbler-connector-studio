import { ChildProcess, execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { BuildAndTestResult, BuildLogEvent } from '../../shared/types';

const execFileAsync = promisify(execFile);
type LogCallback = (event: BuildLogEvent) => void;

let activeChild: ChildProcess | null = null;
let lastProfileDir: string | null = null;

function emit(cb: LogCallback, stream: BuildLogEvent['stream'], text: string) {
  cb({
    stream,
    text,
    timestamp: new Date().toISOString(),
  });
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function waitForProfileUnlock(profileDir: string, timeoutMs = 4000): Promise<void> {
  const lockFiles = ['parent.lock', 'lock', '.parentlock'].map((f) => path.join(profileDir, f));
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    let locked = false;
    for (const lf of lockFiles) {
      if (await fileExists(lf)) {
        // On Windows, Firefox holds an exclusive handle on parent.lock while running
        try {
          const handle = await fs.open(lf, 'r+');
          await handle.close();
        } catch {
          locked = true;
          break;
        }
      }
    }
    if (!locked) return;
    await new Promise((r) => setTimeout(r, 250));
  }
}

function runCommandStreaming(
  command: string,
  args: string[],
  cwd: string,
  onLog: LogCallback
): Promise<number> {
  return new Promise((resolve, reject) => {
    emit(onLog, 'system', `$ ${command} ${args.join(' ')}\n`);

    const child = spawn(command, args, {
      cwd,
      shell: process.platform === 'win32',
      env: { ...process.env, FORCE_COLOR: '0' },
    });

    activeChild = child;

    child.stdout?.on('data', (chunk: Buffer) => {
      emit(onLog, 'stdout', chunk.toString('utf8'));
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      emit(onLog, 'stderr', chunk.toString('utf8'));
    });

    child.on('error', (err) => {
      if (activeChild === child) activeChild = null;
      reject(err);
    });

    child.on('close', (code) => {
      if (activeChild === child) activeChild = null;
      resolve(code ?? 1);
    });
  });
}

async function detectPackageManager(repoDir: string): Promise<'pnpm' | 'npm'> {
  if (await fileExists(path.join(repoDir, 'pnpm-lock.yaml'))) {
    return 'pnpm';
  }
  return 'npm';
}

async function detectFirefoxBuildArgs(
  repoDir: string,
  pm: 'pnpm' | 'npm'
): Promise<string[]> {
  const pkgPath = path.join(repoDir, 'package.json');
  const pkgRaw = await fs.readFile(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw) as { scripts?: Record<string, string> };
  const scripts = pkg.scripts || {};

  if (scripts['build:firefox']) return ['run', 'build:firefox'];
  if (scripts['dist:firefox']) return ['run', 'dist:firefox'];
  if (scripts['build']) {
    return pm === 'npm' ? ['run', 'build', '--', 'firefox'] : ['run', 'build', 'firefox'];
  }

  throw new Error('Could not find a Firefox build script in package.json.');
}

async function locateFirefoxBuildOutput(repoDir: string): Promise<string | null> {
  const candidates = [
    path.join(repoDir, 'build', 'firefox'),
    path.join(repoDir, 'build'),
    path.join(repoDir, 'dist', 'firefox'),
    path.join(repoDir, 'dist'),
  ];

  for (const dir of candidates) {
    if (await fileExists(path.join(dir, 'manifest.json'))) {
      return dir;
    }
  }
  return null;
}

export async function stopActiveProcess(onLog?: LogCallback): Promise<void> {
  const child = activeChild;
  activeChild = null;
  if (!child || child.exitCode !== null) return;

  const pid = child.pid;
  if (onLog) {
    emit(onLog, 'system', '\n[Closing previous Firefox / build test session cleanly...]\n');
  }

  const exitPromise = new Promise<void>((resolve) => {
    child.once('close', () => resolve());
    setTimeout(() => resolve(), 3500);
  });

  if (pid) {
    if (process.platform === 'win32') {
      // Graceful WM_CLOSE first so Firefox flushes Last.fm cookies & extension storage
      try {
        await execFileAsync('taskkill', ['/PID', String(pid), '/T']);
      } catch {
        // Ignore if already exited
      }
      await exitPromise;
      if (child.exitCode === null) {
        try {
          await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F']);
        } catch {
          // Ignore
        }
      }
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
      await exitPromise;
      if (child.exitCode === null) {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    }
  }

  if (lastProfileDir) {
    await waitForProfileUnlock(lastProfileDir);
  }
}

async function ensurePersistentFirefoxProfile(profileDir: string): Promise<void> {
  await fs.mkdir(profileDir, { recursive: true });
  const userJsPath = path.join(profileDir, 'user.js');
  let existing = '';
  try {
    existing = await fs.readFile(userJsPath, 'utf8');
  } catch {
    // file does not exist yet
  }

  const requiredPrefs = [
    'user_pref("extensions.webextensions.keepStorageOnUninstall", true);',
    'user_pref("extensions.webextensions.keepUuidOnUninstall", true);',
  ];

  const missing = requiredPrefs.filter((line) => !existing.includes(line));
  if (missing.length > 0) {
    const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
    await fs.writeFile(userJsPath, `${existing}${prefix}${missing.join('\n')}\n`, 'utf8');
  }
}

function quoteIfWindows(arg: string): string {
  if (process.platform !== 'win32') return arg;
  return /[\s&()^%]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

export async function buildAndLaunchFirefox(params: {
  repoDir: string;
  targetUrl: string;
  firefoxBinaryPath: string;
  firefoxProfileDir: string;
  onLog: LogCallback;
}): Promise<BuildAndTestResult> {
  const { repoDir, targetUrl, firefoxBinaryPath, firefoxProfileDir, onLog } = params;

  lastProfileDir = firefoxProfileDir;
  await stopActiveProcess(onLog);

  const pm = await detectPackageManager(repoDir);
  emit(onLog, 'system', `Detected package manager: ${pm}\n`);

  const hasNodeModules = await fileExists(path.join(repoDir, 'node_modules'));
  if (!hasNodeModules) {
    emit(onLog, 'system', 'node_modules missing — installing dependencies...\n');
    const installCode = await runCommandStreaming(pm, ['install'], repoDir, onLog);
    if (installCode !== 0) {
      return {
        success: false,
        buildOutputDir: null,
        webExtLaunched: false,
        error: `${pm} install exited with code ${installCode}`,
      };
    }
  }

  const buildArgs = await detectFirefoxBuildArgs(repoDir, pm);
  const buildCode = await runCommandStreaming(pm, buildArgs, repoDir, onLog);
  if (buildCode !== 0) {
    return {
      success: false,
      buildOutputDir: null,
      webExtLaunched: false,
      error: `Firefox build exited with code ${buildCode}`,
    };
  }

  const buildOutputDir = await locateFirefoxBuildOutput(repoDir);
  if (!buildOutputDir) {
    return {
      success: false,
      buildOutputDir: null,
      webExtLaunched: false,
      error: 'Build succeeded, but no manifest.json was found in build/firefox, build/, or dist/.',
    };
  }

  emit(onLog, 'system', `\nBuild ready at: ${buildOutputDir}\n`);

  await ensurePersistentFirefoxProfile(firefoxProfileDir);
  await waitForProfileUnlock(firefoxProfileDir);
  emit(onLog, 'system', `Using persistent Firefox test profile: ${firefoxProfileDir}\n`);

  const webExtArgs = [
    'run',
    '--source-dir',
    buildOutputDir,
    '--firefox-profile',
    firefoxProfileDir,
    '--profile-create-if-missing',
    '--keep-profile-changes',
  ];
  if (targetUrl) webExtArgs.push('--start-url', targetUrl);
  if (firefoxBinaryPath.trim()) webExtArgs.push('--firefox', firefoxBinaryPath.trim());

  const manualInstructions =
    `web-ext could not be launched automatically.\n` +
    `Load the extension manually in Firefox:\n` +
    `1. Open about:debugging#/runtime/this-firefox\n` +
    `2. Click "Load Temporary Add-on..."\n` +
    `3. Select: ${path.join(buildOutputDir, 'manifest.json')}\n` +
    `4. Open ${targetUrl || 'the target music site'} and play a track to verify scrobbling.`;

  return new Promise((resolve) => {
    emit(onLog, 'system', `$ npx --yes web-ext ${webExtArgs.join(' ')}\n`);

    const spawnArgs = ['--yes', 'web-ext', ...webExtArgs].map(quoteIfWindows);
    const child = spawn('npx', spawnArgs, {
      cwd: repoDir,
      shell: process.platform === 'win32',
      detached: process.platform !== 'win32',
    });

    activeChild = child;
    let settled = false;

    const settleOnce = (res: BuildAndTestResult) => {
      if (!settled) {
        settled = true;
        resolve(res);
      }
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      emit(onLog, 'stdout', text);
      if (/Installed .* as a temporary add-on|Running web extension/i.test(text)) {
        settleOnce({ success: true, buildOutputDir, webExtLaunched: true });
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      emit(onLog, 'stderr', chunk.toString('utf8'));
    });

    child.on('error', (err) => {
      if (activeChild === child) activeChild = null;
      emit(onLog, 'stderr', `web-ext spawn error: ${err.message}\n${manualInstructions}\n`);
      settleOnce({ success: true, buildOutputDir, webExtLaunched: false, manualInstructions });
    });

    child.on('close', (code) => {
      if (activeChild === child) activeChild = null;
      if (!settled) {
        if (code === 0) {
          settleOnce({ success: true, buildOutputDir, webExtLaunched: true });
        } else {
          emit(onLog, 'system', `\n${manualInstructions}\n`);
          settleOnce({ success: true, buildOutputDir, webExtLaunched: false, manualInstructions });
        }
      }
    });

    setTimeout(() => {
      if (!settled && activeChild === child) {
        settleOnce({ success: true, buildOutputDir, webExtLaunched: true });
      }
    }, 6000);
  });
}
