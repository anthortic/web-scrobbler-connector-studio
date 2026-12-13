import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AppSettings,
  BuildLogEvent,
  ConnectorIssue,
  CreatePrInput,
  DiagnoseAndFixInput,
  DomCaptureResult,
} from '../shared/types';
import { buildAndLaunchFirefox, stopActiveProcess } from './services/buildRunnerService';
import { writeConnectorFiles } from './services/connectorWriterService';
import { captureWebviewDom, testConnectorSelectorsInWebview } from './services/domCaptureService';
import {
  diagnoseAndFixConnectorWithGemini,
  generateConnectorWithGemini,
} from './services/geminiService';
import {
  LOCAL_CONFIDENCE_THRESHOLD,
  tryGenerateConnectorLocally,
} from './services/localAnalyzerService';
import {
  getRepoPatternIndex,
  invalidateRepoPatternCache,
} from './services/repoPatternMinerService';
import {
  cloneOrSyncRepo,
  createOrCheckoutFeatureBranch,
  detectDefaultBranch,
  getGitDiff,
  getRepoStatus,
  popDraftStashForBranch,
  pushBranchToFork,
  runGit,
  stageAndCommitConnector,
  stashDraftForBranch,
} from './services/gitService';
import {
  ensureUserFork,
  fetchConnectorRequestIssues,
  openPullRequest,
} from './services/githubService';
import { getSettings, getWorkStates, saveSettings, upsertWorkState } from './services/store';

let mainWindow: BrowserWindow | null = null;

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1180,
    minHeight: 740,
    backgroundColor: '#020617',
    title: 'Web Scrobbler Connector Studio',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false,
    },
  });

  // Force popup players (window.open / target="_blank") to stay inside the same <webview>
  mainWindow.webContents.on('did-attach-webview', (_event, guestWebContents) => {
    guestWebContents.setWindowOpenHandler(({ url }) => {
      if (url && /^https?:\/\//i.test(url)) {
        guestWebContents.loadURL(url);
      }
      return { action: 'deny' };
    });
  });

  const previewSession = session.fromPartition('persist:scrobbler-preview');
  const cleanUA = previewSession
    .getUserAgent()
    .replace(/Electron\/\S+\s?/g, '')
    .replace(/web-scrobbler-connector-studio\/\S+\s?/g, '');
  previewSession.setUserAgent(cleanUA);

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function buildAppMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      label: 'Help',
      role: 'help',
      submenu: [
        {
          label: 'Web Scrobbler Repository',
          click: () => {
            void shell.openExternal('https://github.com/web-scrobbler/web-scrobbler');
          },
        },
        {
          label: 'Connector Studio Releases',
          click: () => {
            void shell.openExternal(
              'https://github.com/anthortic/web-scrobbler-connector-studio/releases'
            );
          },
        },
        { type: 'separator' },
        {
          label: `Version ${app.getVersion()}`,
          enabled: false,
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function sendBuildLog(event: BuildLogEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('build:log', event);
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('settings:get', () => getSettings());
  ipcMain.handle('settings:save', (_e, next: AppSettings) => saveSettings(next));

  ipcMain.handle('dialog:pickDirectory', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle('dialog:pickFile', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle('repo:status', async () => {
    const { repoDir } = getSettings();
    return getRepoStatus(repoDir);
  });

  ipcMain.handle('repo:sync', async (_e, autoCreateFork: boolean) => {
    const { repoDir, githubToken } = getSettings();
    const res = await cloneOrSyncRepo({ repoDir, githubToken, autoCreateFork });
    invalidateRepoPatternCache();
    return res;
  });

  ipcMain.handle('workstates:get', () => getWorkStates());

  ipcMain.handle('github:fetchIssues', async () => {
    const { githubToken } = getSettings();
    return fetchConnectorRequestIssues(githubToken);
  });

  ipcMain.handle('dom:capture', async (_e, webContentsId: number) => {
    const { repoDir } = getSettings();
    const repoIndex = await getRepoPatternIndex(repoDir);
    if (repoIndex) {
      sendBuildLog({
        stream: 'system',
        text: `[Repo Pattern Bank] Indexed ${repoIndex.totalConnectorFiles} connectors (${repoIndex.declarativeProfileCount} declarative profiles) from src/connectors/\n`,
        timestamp: new Date().toISOString(),
      });
    }
    return captureWebviewDom(webContentsId, repoIndex);
  });

  ipcMain.handle(
    'dom:testSelectors',
    async (_e, params: { webContentsId: number; connectorCode: string }) => {
      return testConnectorSelectorsInWebview(params.webContentsId, params.connectorCode);
    }
  );

  ipcMain.handle(
    'connector:generateAndApply',
    async (
      _e,
      params: { issue: ConnectorIssue; capture: DomCaptureResult; forceGemini?: boolean }
    ) => {
      const settings = getSettings();
      const mode = settings.analysisMode || 'local-first';
      let generated;

      if (!params.forceGemini && mode !== 'gemini-only') {
        const local = tryGenerateConnectorLocally({
          issue: params.issue,
          capture: params.capture,
          allowLowConfidence: mode === 'local-only',
        });

        if (local.payload) {
          sendBuildLog({
            stream: 'system',
            text: `[OK] Local Pattern Engine matched (${local.confidence}% confidence): ${local.reasonSummary} — skipped Gemini API.\n`,
            timestamp: new Date().toISOString(),
          });
          generated = local.payload;
        } else if (mode === 'local-only') {
          throw new Error(
            `Local Pattern Engine could not build a connector (${local.confidence}% confidence): ${local.reasonSummary}. Switch to "Local First → Gemini Failsafe" in Settings or click Retry with Gemini.`
          );
        } else {
          sendBuildLog({
            stream: 'system',
            text: `[Local Engine] Confidence ${local.confidence}% (< ${LOCAL_CONFIDENCE_THRESHOLD}%): ${local.reasonSummary}. Falling back to Gemini API...\n`,
            timestamp: new Date().toISOString(),
          });
        }
      }

      if (!generated) {
        const geminiRes = await generateConnectorWithGemini({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          repoDir: settings.repoDir,
          issue: params.issue,
          capture: params.capture,
        });
        generated = { ...geminiRes, source: 'gemini' as const };
        sendBuildLog({
          stream: 'system',
          text: `[OK] Gemini API generated connector for ${generated.label}.\n`,
          timestamp: new Date().toISOString(),
        });
      }

      const branchName = `connector/${generated.siteSlug}-${params.issue.number}`;
      await createOrCheckoutFeatureBranch(settings.repoDir, branchName);

      const { connectorRelPath, connectorAbsPath } = await writeConnectorFiles({
        repoDir: settings.repoDir,
        payload: generated,
      });

      const connectorsTsDiff = await getGitDiff(settings.repoDir, 'src/core/connectors.ts');
      const connectorCode = await fs.readFile(connectorAbsPath, 'utf8');

      upsertWorkState({
        issueNumber: params.issue.number,
        issueTitle: params.issue.title,
        siteSlug: generated.siteSlug,
        label: generated.label,
        branchName,
        connectorRelPath,
        status: 'drafted',
      });

      return {
        branchName,
        connectorRelPath,
        connectorAbsPath,
        connectorCode,
        connectorsTsDiff,
        generated,
      };
    }
  );

  ipcMain.handle('connector:diagnoseAndFix', async (_e, input: DiagnoseAndFixInput) => {
    const settings = getSettings();
    const modelName = settings.geminiModel?.trim() || 'gemini-3.8-flash';
    const startedAt = Date.now();

    sendBuildLog({
      stream: 'system',
      text:
        `[AI Diagnose] Sending to Gemini (${modelName}) | DOM: ${(
          input.capture.htmlByteLength / 1024
        ).toFixed(1)} KB | Hint: ${input.userHint ? `"${input.userHint}"` : '(none)'}...\n`,
      timestamp: new Date().toISOString(),
    });

    const fixed = await diagnoseAndFixConnectorWithGemini({
      apiKey: settings.geminiApiKey,
      model: modelName,
      repoDir: settings.repoDir,
      input,
    });

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    sendBuildLog({
      stream: 'system',
      text: `[AI Diagnose] Response received from ${modelName} in ${elapsedSec}s — formatting & writing fix...\n`,
      timestamp: new Date().toISOString(),
    });

    // Keep the existing connector filename/slug so we patch in place without leaving orphan files
    const existingSlug = path.basename(input.connectorRelPath, '.ts');
    if (existingSlug) {
      fixed.siteSlug = existingSlug;
    }

    const { connectorRelPath, connectorAbsPath } = await writeConnectorFiles({
      repoDir: settings.repoDir,
      payload: fixed,
    });

    const connectorsTsDiff = await getGitDiff(settings.repoDir, 'src/core/connectors.ts');
    const connectorCode = await fs.readFile(connectorAbsPath, 'utf8');

    sendBuildLog({
      stream: 'system',
      text: `[OK] AI Diagnosis & Fix applied: ${fixed.diagnosis || 'Updated selectors'}\n`,
      timestamp: new Date().toISOString(),
    });

    return {
      branchName: input.branchName,
      connectorRelPath,
      connectorAbsPath,
      connectorCode,
      connectorsTsDiff,
      generated: fixed,
    };
  });

  ipcMain.handle('connector:loadExisting', async (_e, issueNumber: number) => {
    const work = getWorkStates()[issueNumber];
    if (!work) return null;

    const { repoDir } = getSettings();
    const status = await getRepoStatus(repoDir);
    if (!status.exists) return null;

    let activeBranch = status.currentBranch;
    let switchedBranch = false;

    if (activeBranch !== work.branchName) {
      try {
        if (!status.isClean && activeBranch) {
          await stashDraftForBranch(repoDir, activeBranch);
        }
        await runGit(['checkout', work.branchName], repoDir);
        await popDraftStashForBranch(repoDir, work.branchName);
        activeBranch = work.branchName;
        switchedBranch = true;
      } catch {
        // Branch may not exist locally; fall back to reading disk/git show below
      }
    }

    const connectorAbsPath = path.join(repoDir, work.connectorRelPath);
    let connectorCode: string | null = null;

    if (activeBranch === work.branchName) {
      try {
        connectorCode = await fs.readFile(connectorAbsPath, 'utf8');
      } catch {
        // fall through
      }
    }

    if (connectorCode === null) {
      try {
        const { stdout } = await runGit(
          ['show', `${work.branchName}:${work.connectorRelPath}`],
          repoDir
        );
        connectorCode = stdout ? stdout + '\n' : null;
      } catch {
        // Draft may be uncommitted on disk
        try {
          connectorCode = await fs.readFile(connectorAbsPath, 'utf8');
        } catch {
          return null;
        }
      }
    }

    if (connectorCode === null) return null;

    let connectorsTsDiff = '';
    if (activeBranch === work.branchName) {
      connectorsTsDiff = await getGitDiff(repoDir, 'src/core/connectors.ts').catch(() => '');
    }
    if (!connectorsTsDiff) {
      try {
        const { stdout } = await runGit(
          ['diff', `upstream/${status.defaultBranch}...${work.branchName}`, '--', 'src/core/connectors.ts'],
          repoDir
        );
        connectorsTsDiff = stdout;
      } catch {
        connectorsTsDiff = '';
      }
    }

    const dirtyWarning =
      activeBranch !== work.branchName && !status.isClean
        ? `Note: Your repo currently has uncommitted changes on branch "${activeBranch}", so this preview was loaded read-only from "${work.branchName}". Commit or stash changes on "${activeBranch}" before saving edits here.`
        : `Loaded saved ${work.status} work from ${work.connectorRelPath} (branch ${work.branchName}).`;

    if (switchedBranch) {
      sendBuildLog({
        stream: 'system',
        text: `[OK] Checked out saved branch ${work.branchName} (${work.connectorRelPath})\n`,
        timestamp: new Date().toISOString(),
      });
    }

    return {
      branchName: work.branchName,
      connectorRelPath: work.connectorRelPath,
      connectorAbsPath,
      connectorCode,
      connectorsTsDiff,
      generated: {
        siteSlug: work.siteSlug,
        label: work.label,
        id: work.siteSlug.replace(/-/g, ''),
        matches: [],
        connectorCode,
        connectorsTsEntry: '',
        detectedSelectorsSummary: `Resumed ${work.status} connector for ${work.label} (${work.connectorRelPath}).`,
        notes: dirtyWarning,
      },
    };
  });

  ipcMain.handle(
    'connector:saveEdits',
    async (_e, params: { connectorRelPath: string; connectorCode: string }) => {
      const { repoDir } = getSettings();
      const absPath = path.join(repoDir, params.connectorRelPath);
      await fs.writeFile(absPath, params.connectorCode, 'utf8');
      const [connectorsTsDiff, fullDiff] = await Promise.all([
        getGitDiff(repoDir, 'src/core/connectors.ts'),
        getGitDiff(repoDir),
      ]);
      return { connectorsTsDiff, fullDiff };
    }
  );

  ipcMain.handle('git:diff', async () => {
    const { repoDir } = getSettings();
    return getGitDiff(repoDir);
  });

  ipcMain.handle('build:firefox', async (_e, targetUrl: string) => {
    const { repoDir, firefoxBinaryPath } = getSettings();
    const firefoxProfileDir = path.join(app.getPath('userData'), 'firefox-test-profile');
    return buildAndLaunchFirefox({
      repoDir,
      targetUrl,
      firefoxBinaryPath,
      firefoxProfileDir,
      onLog: sendBuildLog,
    });
  });

  ipcMain.handle('build:stop', async () => {
    await stopActiveProcess(sendBuildLog);
  });

  ipcMain.handle(
    'git:commitFix',
    async (
      _e,
      params: {
        issue: ConnectorIssue;
        siteSlug: string;
        label: string;
        branchName: string;
        connectorRelPath: string;
      }
    ) => {
      const { repoDir } = getSettings();
      const commitMessage = `Add ${params.label} connector (closes #${params.issue.number})`;
      const commitSha = await stageAndCommitConnector({
        repoDir,
        connectorRelPath: params.connectorRelPath,
        commitMessage,
      });

      const updated = upsertWorkState({
        issueNumber: params.issue.number,
        issueTitle: params.issue.title,
        siteSlug: params.siteSlug,
        label: params.label,
        branchName: params.branchName,
        connectorRelPath: params.connectorRelPath,
        status: 'committed',
        commitSha,
      });

      return updated[params.issue.number];
    }
  );

  ipcMain.handle('github:createPr', async (_e, input: CreatePrInput) => {
    const { repoDir, githubToken } = getSettings();
    if (!githubToken.trim()) {
      throw new Error('GitHub PAT is required to push and create a Pull Request.');
    }

    const fork = await ensureUserFork(githubToken, true);
    const baseBranch = await detectDefaultBranch(repoDir);

    await pushBranchToFork({
      repoDir,
      githubToken,
      forkOwner: fork.forkOwner,
      branchName: input.branchName,
    });

    const pr = await openPullRequest({
      token: githubToken,
      forkOwner: fork.forkOwner,
      branchName: input.branchName,
      baseBranch,
      title: input.title,
      body: input.body,
    });

    const existing = getWorkStates()[input.issueNumber];
    if (existing) {
      upsertWorkState({
        ...existing,
        status: 'pr_opened',
        prUrl: pr.prUrl,
        prNumber: pr.prNumber,
      });
    }

    return pr;
  });
}

app.whenReady().then(() => {
  buildAppMenu();
  registerIpcHandlers();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  void stopActiveProcess();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
