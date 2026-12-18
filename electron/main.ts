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
  updateExistingConnectorWithGemini,
} from './services/geminiService';
import {
  analyzeDestructiveDiff,
  appendMatchesToExistingConnector,
  findExistingConnectorForUrl,
  findExistingConnectorForUrls,
} from './services/existingConnectorService';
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
  formatCommitAndPushBranch,
  createOrCheckoutFeatureBranch,
  detectDefaultBranch,
  formatConnectorFiles,
  getConnectorDiffAgainstUpstream,
  getFileAtUpstream,
  getGitDiff,
  getRepoStatus,
  popDraftStashForBranch,
  pushBranchToFork,
  revertConnectorFilesToUpstream,
  runGit,
  stageAndCommitConnector,
  stashDraftForBranch,
} from './services/gitService';
import {
  ensureUserFork,
  fetchConnectorRequestIssues,
  openPullRequest,
  fetchPullRequestFeedback,
  applyRequiredPrLabels,
  inferRequiredPrLabels,
} from './services/githubService';
import { abortActiveGeminiRequest, setGeminiLogSink } from './services/geminiStreamHelper';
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
  setGeminiLogSink((stream, text) => {
    sendBuildLog({ stream, text, timestamp: new Date().toISOString() });
  });
  ipcMain.handle('ai:cancel', () => abortActiveGeminiRequest());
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

  ipcMain.handle('github:fetchPrFeedback', async (_e, prNumber: number) => {
    const { githubToken } = getSettings();
    return fetchPullRequestFeedback(githubToken, prNumber);
  });

  ipcMain.handle(
    'git:pushPrUpdate',
    async (
      _e,
      params: {
        issueNumber: number;
        branchName: string;
        connectorRelPath: string;
        label: string;
        prNumber: number;
      }
    ) => {
      const { repoDir, githubToken } = getSettings();
      if (!githubToken.trim()) {
        throw new Error('GitHub PAT is required to push updates to your PR.');
      }

      const status = await getRepoStatus(repoDir);
      if (!status.exists) {
        throw new Error('Local web-scrobbler repository is not cloned.');
      }

      if (status.currentBranch !== params.branchName) {
        if (!status.isClean) {
          throw new Error(
            `Cannot switch to "${params.branchName}" while "${status.currentBranch}" has uncommitted changes.`
          );
        }
        await runGit(['checkout', params.branchName], repoDir);
      }

      // Format only files that exist & are relevant
      const candidates = [params.connectorRelPath];
      const { stdout: coreDirty } = await runGit(
        ['status', '--porcelain', '--', 'src/core/connectors.ts'],
        repoDir
      );
      if (coreDirty.trim()) {
        candidates.push('src/core/connectors.ts');
      }

      await formatConnectorFiles(repoDir, candidates);

      // Commit any uncommitted edits/formatting changes
      let newCommitSha: string | undefined;
      const { stdout: porcelain } = await runGit(['status', '--porcelain'], repoDir);
      if (porcelain.trim()) {
        const filesToStage: string[] = [];
        const { stdout: connDirty } = await runGit(
          ['status', '--porcelain', '--', params.connectorRelPath],
          repoDir
        );
        if (connDirty.trim()) filesToStage.push(params.connectorRelPath);
        const { stdout: regDirty } = await runGit(
          ['status', '--porcelain', '--', 'src/core/connectors.ts'],
          repoDir
        );
        if (regDirty.trim()) filesToStage.push('src/core/connectors.ts');

        if (filesToStage.length > 0) {
          await runGit(['add', ...filesToStage], repoDir);
          await runGit(
            ['commit', '-m', `Update ${params.label} connector (PR #${params.prNumber})`],
            repoDir
          );
          const { stdout: sha } = await runGit(['rev-parse', '--short', 'HEAD'], repoDir);
          newCommitSha = sha.trim();
        }
      }

      // Check if local branch is ahead of remote (either from the new commit or earlier local commits)
      let aheadCount = 0;
      try {
        const { stdout: countStr } = await runGit(
          ['rev-list', '--count', `origin/${params.branchName}..HEAD`],
          repoDir
        );
        aheadCount = parseInt(countStr.trim(), 10) || 0;
      } catch {
        aheadCount = 1;
      }

      if (!newCommitSha && aheadCount === 0) {
        const msg = `PR #${params.prNumber} (${params.branchName}) is already up to date on GitHub.`;
        sendBuildLog({
          stream: 'system',
          text: `[PR Update] ${msg}\n`,
          timestamp: new Date().toISOString(),
        });
        return { pushed: false, message: msg };
      }

      const fork = await ensureUserFork(githubToken, false);
      await pushBranchToFork({
        repoDir,
        githubToken,
        forkOwner: fork.forkOwner,
        branchName: params.branchName,
      });
      await runGit(
        ['update-ref', `refs/remotes/origin/${params.branchName}`, 'HEAD'],
        repoDir
      ).catch(() => {});

      const existing = getWorkStates()[params.issueNumber];
      if (existing && newCommitSha) {
        upsertWorkState({ ...existing, commitSha: newCommitSha });
      }

      const msg = `Pushed update${newCommitSha ? ` (${newCommitSha})` : ''} to PR #${params.prNumber} (${params.branchName}) — GitHub CI will re-run automatically.`;
      sendBuildLog({
        stream: 'system',
        text: `[OK] ${msg}\n`,
        timestamp: new Date().toISOString(),
      });
      return { pushed: true, commitSha: newCommitSha, message: msg };
    }
  );

  ipcMain.handle(
    'git:fixPrFormatting',
    async (_e, params: { branchName: string; connectorRelPath: string }) => {
      const { repoDir, githubToken } = getSettings();
      if (!githubToken.trim()) {
        throw new Error('GitHub PAT is required to push formatting fixes.');
      }
      sendBuildLog({
        stream: 'system',
        text: `[Prettier Fix] Running Prettier --write & --check on ${params.branchName}...\n`,
        timestamp: new Date().toISOString(),
      });
      const fork = await ensureUserFork(githubToken, false);
      const res = await formatCommitAndPushBranch({
        repoDir,
        githubToken,
        forkOwner: fork.forkOwner,
        branchName: params.branchName,
        connectorRelPath: params.connectorRelPath,
      });
      sendBuildLog({
        stream: 'system',
        text: (res.pushed ? '[OK] ' : '[Prettier Fix] ') + res.message + '\n',
        timestamp: new Date().toISOString(),
      });
      return res;
    }
  );

  ipcMain.handle(
    'github:applyPrLabels',
    async (
      _e,
      params: {
        prNumber: number;
        categoryLabel: 'new-feature' | 'core-fix' | 'new-connector' | 'fixed-connector' | 'updated' | 'maintenance';
        versionLabel: 'major-change' | 'minor-change' | 'patch-change';
      }
    ) => {
      const { githubToken } = getSettings();
      const res = await applyRequiredPrLabels(githubToken, params.prNumber, {
        categoryLabel: params.categoryLabel,
        versionLabel: params.versionLabel,
      });
      sendBuildLog({
        stream: 'system',
        text: (res.applied ? '[OK] ' : '[PR Labels] ') + res.message + '\n',
        timestamp: new Date().toISOString(),
      });
      return res;
    }
  );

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

  ipcMain.handle('connector:detectExisting', async (_e, url: string) => {
    const { repoDir } = getSettings();
    const match = await findExistingConnectorForUrl(repoDir, url);
    if (!match) return null;
    return {
      label: match.label,
      id: match.id,
      siteSlug: match.siteSlug,
      connectorRelPath: match.connectorRelPath,
      matches: match.matches,
      urlAlreadyMatched: match.urlAlreadyMatched,
    };
  });

  ipcMain.handle('connector:revertFile', async (_e, connectorRelPath: string) => {
    const { repoDir } = getSettings();
    await revertConnectorFilesToUpstream(repoDir, connectorRelPath);
    const absPath = path.join(repoDir, connectorRelPath);
    const connectorCode = await fs.readFile(absPath, 'utf8');
    const [connectorDiff, connectorsTsDiff] = await Promise.all([
      getConnectorDiffAgainstUpstream(repoDir, connectorRelPath),
      getGitDiff(repoDir, 'src/core/connectors.ts'),
    ]);
    sendBuildLog({
      stream: 'system',
      text: `[OK] Reverted ${connectorRelPath} and src/core/connectors.ts to upstream/master\n`,
      timestamp: new Date().toISOString(),
    });
    return {
      connectorCode,
      connectorDiff,
      connectorsTsDiff,
      destructiveWarning: null,
    };
  });

  ipcMain.handle(
    'connector:generateAndApply',
    async (
      _e,
      params: { issue: ConnectorIssue; capture: DomCaptureResult; forceGemini?: boolean }
    ) => {
      const settings = getSettings();
      const allCandidateUrls = Array.from(
        new Set([params.capture.url, ...(params.issue.extractedUrls || [])].filter(Boolean))
      );
      const existing = await findExistingConnectorForUrls(settings.repoDir, allCandidateUrls);

      // UPDATE MODE: Existing connector found — preserve all existing players & guards additively
      if (existing) {
        sendBuildLog({
          stream: 'system',
          text: `[Update Mode] Existing connector detected: ${existing.connectorRelPath} (${existing.label}) — running additive update to preserve all existing players and guards...\n`,
          timestamp: new Date().toISOString(),
        });

        const updated = await updateExistingConnectorWithGemini({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          repoDir: settings.repoDir,
          issue: params.issue,
          capture: params.capture,
          existing,
        });

        const branchName = `fix/${existing.siteSlug}-${params.issue.number}`;
        await createOrCheckoutFeatureBranch(settings.repoDir, branchName);

        const connectorAbsPath = path.join(settings.repoDir, existing.connectorRelPath);
        const normalized = updated.connectorCode.endsWith('\n')
          ? updated.connectorCode
          : updated.connectorCode + '\n';
        await fs.writeFile(connectorAbsPath, normalized, 'utf8');

        let registryModified = false;
        if (!existing.urlAlreadyMatched && updated.additionalMatches?.length) {
          registryModified = await appendMatchesToExistingConnector(
            settings.repoDir,
            existing.id,
            updated.additionalMatches
          );
        }

        await formatConnectorFiles(
          settings.repoDir,
          registryModified
            ? [existing.connectorRelPath, 'src/core/connectors.ts']
            : [existing.connectorRelPath]
        );

        const [connectorCode, connectorDiff, connectorsTsDiff] = await Promise.all([
          fs.readFile(connectorAbsPath, 'utf8'),
          getConnectorDiffAgainstUpstream(settings.repoDir, existing.connectorRelPath),
          getGitDiff(settings.repoDir, 'src/core/connectors.ts'),
        ]);

        const destructiveWarning = analyzeDestructiveDiff(existing.existingCode, connectorCode);
        if (destructiveWarning.isDestructive) {
          sendBuildLog({
            stream: 'stderr',
            text: `[WARNING] ${destructiveWarning.summary}\n`,
            timestamp: new Date().toISOString(),
          });
        } else {
          sendBuildLog({
            stream: 'system',
            text: `[OK] Additive update applied cleanly to ${existing.connectorRelPath}\n`,
            timestamp: new Date().toISOString(),
          });
        }

        upsertWorkState({
          issueNumber: params.issue.number,
          issueTitle: params.issue.title,
          siteSlug: existing.siteSlug,
          label: existing.label,
          branchName,
          connectorRelPath: existing.connectorRelPath,
          mode: 'update',
          status: 'drafted',
        });

        return {
          mode: 'update' as const,
          branchName,
          connectorRelPath: existing.connectorRelPath,
          connectorAbsPath,
          connectorCode,
          connectorDiff,
          connectorsTsDiff,
          destructiveWarning,
          generated: updated,
        };
      }

      // NEW CONNECTOR MODE — always escalate to Gemini if multiple URLs exist or host differs
      const mode = settings.analysisMode || 'local-first';
      const issueUrls = params.issue.extractedUrls || [];
      const hasMultipleUrls = issueUrls.length > 1;
      let urlDiffersFromIssue = false;
      if (params.issue.extractedUrl) {
        try {
          const liveHost = new URL(params.capture.url).hostname.replace(/^www\./, '').toLowerCase();
          const issueHost = new URL(params.issue.extractedUrl).hostname
            .replace(/^www\./, '')
            .toLowerCase();
          urlDiffersFromIssue = liveHost !== issueHost;
        } catch {
          // ignore
        }
      }

      const mustConsultAi = hasMultipleUrls || urlDiffersFromIssue;
      if (mustConsultAi && !params.forceGemini && mode !== 'local-only') {
        sendBuildLog({
          stream: 'system',
          text: `[AI Escalation] ${
            hasMultipleUrls
              ? `Issue references ${issueUrls.length} URLs`
              : 'Live player URL host differs from issue URL'
          } — consulting Gemini directly instead of local-only generation...\n`,
          timestamp: new Date().toISOString(),
        });
      }

      let generated;

      if (!params.forceGemini && !mustConsultAi && mode !== 'gemini-only') {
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

      const [connectorCode, connectorDiff, connectorsTsDiff] = await Promise.all([
        fs.readFile(connectorAbsPath, 'utf8'),
        getConnectorDiffAgainstUpstream(settings.repoDir, connectorRelPath),
        getGitDiff(settings.repoDir, 'src/core/connectors.ts'),
      ]);

      upsertWorkState({
        issueNumber: params.issue.number,
        issueTitle: params.issue.title,
        siteSlug: generated.siteSlug,
        label: generated.label,
        branchName,
        connectorRelPath,
        mode: 'new',
        status: 'drafted',
      });

      return {
        mode: 'new' as const,
        branchName,
        connectorRelPath,
        connectorAbsPath,
        connectorCode,
        connectorDiff,
        connectorsTsDiff,
        destructiveWarning: null,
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

    const [connectorCode, connectorDiff, connectorsTsDiff, upstreamCode] = await Promise.all([
      fs.readFile(connectorAbsPath, 'utf8'),
      getConnectorDiffAgainstUpstream(settings.repoDir, connectorRelPath),
      getGitDiff(settings.repoDir, 'src/core/connectors.ts'),
      getFileAtUpstream(settings.repoDir, connectorRelPath),
    ]);

    const destructiveWarning = upstreamCode
      ? analyzeDestructiveDiff(upstreamCode, connectorCode)
      : null;

    sendBuildLog({
      stream: 'system',
      text: `[OK] AI Diagnosis & Fix applied: ${fixed.diagnosis || 'Updated selectors'}\n`,
      timestamp: new Date().toISOString(),
    });

    return {
      mode: upstreamCode ? ('update' as const) : (input.mode || ('new' as const)),
      branchName: input.branchName,
      connectorRelPath,
      connectorAbsPath,
      connectorCode,
      connectorDiff,
      connectorsTsDiff,
      destructiveWarning,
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

    const [connectorDiff, upstreamCode] = await Promise.all([
      getConnectorDiffAgainstUpstream(repoDir, work.connectorRelPath),
      getFileAtUpstream(repoDir, work.connectorRelPath),
    ]);
    const destructiveWarning = upstreamCode
      ? analyzeDestructiveDiff(upstreamCode, connectorCode)
      : null;

    return {
      mode: upstreamCode ? ('update' as const) : (work.mode || ('new' as const)),
      branchName: work.branchName,
      connectorRelPath: work.connectorRelPath,
      connectorAbsPath,
      connectorCode,
      connectorDiff,
      connectorsTsDiff,
      destructiveWarning,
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
      const [connectorsTsDiff, connectorDiff, fullDiff, upstreamCode] = await Promise.all([
        getGitDiff(repoDir, 'src/core/connectors.ts'),
        getConnectorDiffAgainstUpstream(repoDir, params.connectorRelPath),
        getGitDiff(repoDir),
        getFileAtUpstream(repoDir, params.connectorRelPath),
      ]);
      const destructiveWarning = upstreamCode
        ? analyzeDestructiveDiff(upstreamCode, params.connectorCode)
        : null;
      return { connectorsTsDiff, connectorDiff, fullDiff, destructiveWarning };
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
        mode?: 'new' | 'update';
      }
    ) => {
      const { repoDir } = getSettings();
      const verb = params.mode === 'update' ? 'Update' : 'Add';
      const commitMessage = `${verb} ${params.label} connector (closes #${params.issue.number})`;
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
        mode: params.mode,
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
      mode: input.mode,
    });

    try {
      const requiredLabels = inferRequiredPrLabels(input.branchName, input.title);
      const labelRes = await applyRequiredPrLabels(githubToken, pr.prNumber, requiredLabels);
      sendBuildLog({
        stream: 'system',
        text: (labelRes.applied ? '[OK] ' : '[PR Labels] ') + labelRes.message + '\n',
        timestamp: new Date().toISOString(),
      });
    } catch (labelErr: unknown) {
      sendBuildLog({
        stream: 'system',
        text: `[PR Labels] Could not apply labels to PR #${pr.prNumber}: ${(labelErr as Error).message}\n`,
        timestamp: new Date().toISOString(),
      });
    }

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
