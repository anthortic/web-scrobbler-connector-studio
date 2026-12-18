import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppliedConnectorResult,
  AppSettings,
  BuildLogEvent,
  ConnectorIssue,
  DomCaptureResult,
  ExistingConnectorInfo,
  IssueWorkState,
  LiveSelectorTestResult,
  PrFeedbackSummary,
  RepoStatus,
} from '../shared/types';
import { TopBar } from './components/TopBar';
import { IssueQueue } from './components/IssueQueue';
import { WebviewPane } from './components/WebviewPane';
import { CodeDiffPanel } from './components/CodeDiffPanel';
import { TerminalDrawer } from './components/TerminalDrawer';
import { SettingsModal } from './components/SettingsModal';
import { PullRequestModal } from './components/PullRequestModal';

const EMPTY_SETTINGS: AppSettings = {
  repoDir: '',
  githubToken: '',
  geminiApiKey: '',
  geminiModel: 'gemini-3.8-flash',
  firefoxBinaryPath: '',
  analysisMode: 'local-first',
};

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(EMPTY_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [prModalOpen, setPrModalOpen] = useState(false);

  const [repoStatus, setRepoStatus] = useState<RepoStatus | null>(null);
  const [syncingRepo, setSyncingRepo] = useState(false);

  const [issues, setIssues] = useState<ConnectorIssue[]>([]);
  const [fetchingIssues, setFetchingIssues] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState<ConnectorIssue | null>(null);
  const [targetUrl, setTargetUrl] = useState('');
  const [activeWebviewId, setActiveWebviewId] = useState<number | null>(null);
  const selectedIssueNumRef = useRef<number | null>(null);
  const startupSyncRanRef = useRef(false);
  const startupFetchRanRef = useRef(false);

  const [workStates, setWorkStates] = useState<Record<number, IssueWorkState>>({});
  const [analyzing, setAnalyzing] = useState(false);
  const [lastCapture, setLastCapture] = useState<DomCaptureResult | null>(null);
  const [existingConnector, setExistingConnector] = useState<ExistingConnectorInfo | null>(null);
  const [applied, setApplied] = useState<AppliedConnectorResult | null>(null);
  const [committing, setCommitting] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [prFeedback, setPrFeedback] = useState<PrFeedbackSummary | null>(null);
  const [loadingPrFeedback, setLoadingPrFeedback] = useState(false);
  const [includePrFeedbackInAi, setIncludePrFeedbackInAi] = useState(true);
  const [analyzeStatus, setAnalyzeStatus] = useState<string | null>(null);

  const [terminalOpen, setTerminalOpen] = useState(true);
  const [logs, setLogs] = useState<BuildLogEvent[]>([]);
  const [toast, setToast] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  const showToast = useCallback((kind: 'info' | 'error', text: string) => {
    setToast({ kind, text });
    if (kind === 'error') {
      setLogs((prev) => [
        ...prev.slice(-800),
        {
          stream: 'stderr',
          text: `[ERROR ${new Date().toLocaleTimeString()}] ${text}\n`,
          timestamp: new Date().toISOString(),
        },
      ]);
      setTerminalOpen(true);
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.kind === 'error' ? 10000 : 6500;
    const t = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    (async () => {
      try {
        const [loadedSettings, status, states] = await Promise.all([
          window.studioApi.getSettings(),
          window.studioApi.getRepoStatus(),
          window.studioApi.getIssueWorkStates(),
        ]);
        setSettings(loadedSettings);
        setRepoStatus(status);
        setWorkStates(states);

        if (!startupFetchRanRef.current) {
          startupFetchRanRef.current = true;
          void (async () => {
            setFetchingIssues(true);
            setLogs((prev) => [
              ...prev.slice(-800),
              {
                stream: 'system' as const,
                text: '--- Auto-fetching connector requests on launch ---\n',
                timestamp: new Date().toISOString(),
              },
            ]);
            try {
              const list = await window.studioApi.fetchConnectorIssues();
              setIssues(list);
              setLogs((prev) => [
                ...prev.slice(-800),
                {
                  stream: 'system' as const,
                  text: `[OK] Loaded ${list.length} open connector request issue(s) on launch.\n`,
                  timestamp: new Date().toISOString(),
                },
              ]);
            } catch (fetchErr: unknown) {
              showToast('error', `Startup issue fetch failed: ${(fetchErr as Error).message}`);
            } finally {
              setFetchingIssues(false);
            }
          })();
        }

        if (status.exists && !startupSyncRanRef.current) {
          startupSyncRanRef.current = true;
          setSyncingRepo(true);
          setLogs((prev) => [
            ...prev.slice(-800),
            {
              stream: 'system',
              text: '--- Auto-Syncing Repo on Launch ---\n',
              timestamp: new Date().toISOString(),
            },
          ]);
          try {
            const syncRes = await window.studioApi.syncRepo(true);
            setRepoStatus(syncRes.status);
            setLogs((prev) => [
              ...prev.slice(-800),
              ...syncRes.log.map((line) => ({
                stream: 'system' as const,
                text: `${line}\n`,
                timestamp: new Date().toISOString(),
              })),
              {
                stream: 'system' as const,
                text: '[OK] Repository synced on launch.\n',
                timestamp: new Date().toISOString(),
              },
            ]);
          } catch (syncErr: unknown) {
            showToast('error', `Auto-sync failed: ${(syncErr as Error).message}`);
          } finally {
            setSyncingRepo(false);
          }
        }
      } catch (err: unknown) {
        showToast('error', (err as Error).message);
      }
    })();

    const unsubscribe = window.studioApi.onBuildLog((event) => {
      setLogs((prev) => [...prev.slice(-800), event]);
    });
    return unsubscribe;
  }, [showToast]);

  const appendSystemLog = useCallback((text: string) => {
    setLogs((prev) => [
      ...prev.slice(-800),
      { stream: 'system', text: `${text}\n`, timestamp: new Date().toISOString() },
    ]);
  }, []);

  const handleSaveSettings = async (next: AppSettings) => {
    const saved = await window.studioApi.saveSettings(next);
    setSettings(saved);
    const status = await window.studioApi.getRepoStatus();
    setRepoStatus(status);
    showToast('info', 'Settings saved.');
  };

  const handleSyncRepo = async () => {
    setSyncingRepo(true);
    setTerminalOpen(true);
    appendSystemLog('--- Repo Clone / Sync ---');
    try {
      const res = await window.studioApi.syncRepo(true);
      setRepoStatus(res.status);
      res.log.forEach((line) => appendSystemLog(line));
      showToast('info', 'Repository synced successfully.');
    } catch (err: unknown) {
      const msg = (err as Error).message;
      appendSystemLog(`Error: ${msg}`);
      showToast('error', msg);
    } finally {
      setSyncingRepo(false);
    }
  };

  const handleFetchIssues = async () => {
    setFetchingIssues(true);
    try {
      const list = await window.studioApi.fetchConnectorIssues();
      setIssues(list);
      showToast('info', `Loaded ${list.length} open connector request issues (newest first).`);
    } catch (err: unknown) {
      showToast('error', (err as Error).message);
    } finally {
      setFetchingIssues(false);
    }
  };

  useEffect(() => {
    if (!targetUrl || !repoStatus?.exists) {
      setExistingConnector(null);
      return;
    }
    let cancelled = false;
    void window.studioApi
      .detectExistingConnector(targetUrl)
      .then((found) => {
        if (!cancelled) setExistingConnector(found);
      })
      .catch(() => {
        if (!cancelled) setExistingConnector(null);
      });
    return () => {
      cancelled = true;
    };
  }, [targetUrl, repoStatus?.exists]);

  const loadPrFeedbackForIssue = useCallback(
    async (issueNumber: number, prNumber: number) => {
      setLoadingPrFeedback(true);
      try {
        const fb = await window.studioApi.fetchPrFeedback(prNumber);
        if (selectedIssueNumRef.current !== issueNumber) return;
        setPrFeedback(fb);
        const failed = fb.checks.filter(
          (c) =>
            c.conclusion &&
            c.conclusion !== 'success' &&
            c.conclusion !== 'neutral' &&
            c.conclusion !== 'skipped'
        ).length;
        const notes = fb.reviews.length + fb.inlineComments.length + fb.issueComments.length;
        appendSystemLog(
          `[PR #${prNumber}] Pulled latest GitHub status (${fb.merged ? 'merged' : fb.state}) | ${notes} review/comment(s) | ${failed} failed CI check(s)`
        );
      } catch (err: unknown) {
        if (selectedIssueNumRef.current === issueNumber) {
          appendSystemLog(`[PR #${prNumber}] Could not load PR feedback: ${(err as Error).message}`);
        }
      } finally {
        if (selectedIssueNumRef.current === issueNumber) {
          setLoadingPrFeedback(false);
        }
      }
    },
    [appendSystemLog]
  );

  const handleSelectIssue = (issue: ConnectorIssue) => {
    selectedIssueNumRef.current = issue.number;
    setSelectedIssue(issue);
    setTargetUrl(issue.extractedUrl || '');
    setApplied(null);
    setLastCapture(null);
    setPrFeedback(null);
    setLoadingPrFeedback(false);

    const existingWork = workStates[issue.number];
    if (existingWork?.prNumber) {
      void loadPrFeedbackForIssue(issue.number, existingWork.prNumber);
    }

    if (workStates[issue.number]) {
      void (async () => {
        try {
          const existing = await window.studioApi.loadExistingConnector(issue.number);
          if (selectedIssueNumRef.current !== issue.number) return;
          if (existing) {
            setApplied(existing);
            const nextStatus = await window.studioApi.getRepoStatus();
            setRepoStatus(nextStatus);
          }
        } catch (err: unknown) {
          showToast('error', (err as Error).message);
        }
      })();
    }
  };

  const handleTestLive = useCallback(
    async (connectorCode: string): Promise<LiveSelectorTestResult | null> => {
      if (activeWebviewId === null) return null;
      try {
        return await window.studioApi.testSelectorsLive({
          webContentsId: activeWebviewId,
          connectorCode,
        });
      } catch {
        return null;
      }
    },
    [activeWebviewId]
  );

  const handleTrackChange = useCallback(
    (res: LiveSelectorTestResult) => {
      const state =
        res.isPlaying === true ? 'Playing' : res.isPlaying === false ? 'Paused' : 'Unknown';
      appendSystemLog(
        `[LIVE] ${res.artist || '?'} — ${res.track || '?'} (${state})`
      );
    },
    [appendSystemLog]
  );

  const runConnectorGeneration = async (
    issue: ConnectorIssue,
    capture: DomCaptureResult,
    forceGemini = false,
    webContentsIdForCheck?: number
  ) => {
    setAnalyzeStatus(forceGemini ? 'AI retry...' : 'Generating...');
    let result = await window.studioApi.generateAndApplyConnector({
      issue,
      capture,
      forceGemini,
    });

    setApplied(result);
    const engineTag =
      result.generated.source === 'local'
        ? `Local Engine (${result.generated.confidence ?? ''}%)`
        : 'Gemini API';
    appendSystemLog(
      `[OK] Generated ${result.connectorRelPath} via ${engineTag} on branch ${result.branchName}`
    );

    // 1-shot Auto-Diagnose: immediately verify live in the webview; if selectors missed artist/track/player, send Analysis details back to Gemini to diagnose & fix
    const wcId = webContentsIdForCheck ?? activeWebviewId;
    const canAutoDiagnose =
      wcId !== null &&
      settings.analysisMode !== 'local-only' &&
      Boolean(settings.geminiApiKey?.trim());

    if (canAutoDiagnose && wcId !== null) {
      try {
        setAnalyzeStatus('Testing live...');
        const liveCheck = await window.studioApi.testSelectorsLive({
          webContentsId: wcId,
          connectorCode: result.connectorCode,
        });

        const missedTarget =
          !liveCheck.playerFound || !liveCheck.artist || !liveCheck.track;

        if (missedTarget) {
          setDiagnosing(true);
          setAnalyzeStatus('AI retry...');
          setTerminalOpen(true);
          appendSystemLog(
            `[Auto-Diagnose] Live check missed target (player=${liveCheck.playerFound}, artist=${liveCheck.artist || 'none'}, track=${liveCheck.track || 'none'}) — sending Analysis pane details back to AI for diagnosis & fix...`
          );
          const freshCapture = await window.studioApi
            .captureWebviewDom(wcId)
            .catch(() => capture);
          setLastCapture(freshCapture);

          result = await window.studioApi.diagnoseAndFixConnector({
            issue,
            previousCode: result.connectorCode,
            previousSummary: result.generated.detectedSelectorsSummary,
            previousNotes: result.generated.notes,
            capture: freshCapture,
            liveTest: liveCheck,
            connectorRelPath: result.connectorRelPath,
            branchName: result.branchName,
            mode: result.mode,
          });
          setApplied(result);
          showToast('info', `Auto-diagnosed and updated ${result.connectorRelPath}.`);
        } else {
          showToast('info', `Generated ${result.connectorRelPath} via ${engineTag}.`);
        }
      } catch (diagErr: unknown) {
        appendSystemLog(`[Auto-Diagnose] Skipped/failed: ${(diagErr as Error).message}`);
      } finally {
        setDiagnosing(false);
      }
    } else {
      showToast('info', `Generated ${result.connectorRelPath} via ${engineTag}.`);
    }

    const [nextStatus, nextStates] = await Promise.all([
      window.studioApi.getRepoStatus(),
      window.studioApi.getIssueWorkStates(),
    ]);
    setRepoStatus(nextStatus);
    setWorkStates(nextStates);
  };

  const handleDiagnoseAndFix = async (params: {
    code: string;
    liveTest: LiveSelectorTestResult | null;
    userHint?: string;
  }) => {
    if (!selectedIssue || !applied) return;
    setDiagnosing(true);
    setAnalyzeStatus('AI retry...');
    setTerminalOpen(true);
    appendSystemLog(
      `--- AI Diagnosis & Fix (#${selectedIssue.number})${params.userHint ? ` | Hint: "${params.userHint}"` : ''} ---`
    );
    try {
      appendSystemLog('[AI Diagnose] Capturing fresh live DOM snapshot...');
      const freshCapture =
        activeWebviewId !== null
          ? await window.studioApi.captureWebviewDom(activeWebviewId).catch(() => lastCapture)
          : lastCapture;

      if (!freshCapture) {
        throw new Error('No DOM snapshot available to diagnose.');
      }
      setLastCapture(freshCapture);

      const fixed = await window.studioApi.diagnoseAndFixConnector({
        issue: selectedIssue,
        previousCode: params.code,
        previousSummary: applied.generated.detectedSelectorsSummary,
        previousNotes: applied.generated.notes,
        capture: freshCapture,
        liveTest: params.liveTest,
        userHint: params.userHint,
        prFeedback: includePrFeedbackInAi ? prFeedback : null,
        connectorRelPath: applied.connectorRelPath,
        branchName: applied.branchName,
        mode: applied.mode,
      });

      setApplied(fixed);
      const nextStatus = await window.studioApi.getRepoStatus();
      setRepoStatus(nextStatus);

      if (activeWebviewId !== null) {
        const postCheck = await window.studioApi
          .testSelectorsLive({
            webContentsId: activeWebviewId,
            connectorCode: fixed.connectorCode,
          })
          .catch(() => null);
        if (postCheck) {
          const playLabel =
            postCheck.isPlaying === true
              ? 'Playing'
              : postCheck.isPlaying === false
                ? 'Paused'
                : 'Unknown';
          appendSystemLog(
            `[OK] Post-fix live check: Player=${postCheck.playerFound ? 'OK' : 'MISSING'} | Artist="${postCheck.artist || '—'}" | Track="${postCheck.track || '—'}" | State=${playLabel}`
          );
          if (postCheck.warnings.length > 0) {
            appendSystemLog(`[AI Diagnose] Remaining warnings: ${postCheck.warnings.join(' · ')}`);
          }
        }
      }

      showToast('info', `Diagnosis & fix applied to ${fixed.connectorRelPath}.`);
    } catch (err: unknown) {
      showToast('error', (err as Error).message);
    } finally {
      setDiagnosing(false);
      setAnalyzeStatus(null);
    }
  };

  const handleAnalyzeAndGenerate = async (webContentsId: number) => {
    if (!selectedIssue) return;
    if (!repoStatus?.exists) {
      showToast('error', 'Please click "Clone / Sync Repo" first before generating a connector.');
      return;
    }

    setAnalyzing(true);
    setAnalyzeStatus('Scanning page...');
    try {
      const capture = await window.studioApi.captureWebviewDom(webContentsId);
      setLastCapture(capture);
      await runConnectorGeneration(selectedIssue, capture, false, webContentsId);
    } catch (err: unknown) {
      showToast('error', (err as Error).message);
    } finally {
      setAnalyzing(false);
      setAnalyzeStatus(null);
    }
  };

  const handleRetryWithGemini = async () => {
    if (!selectedIssue || !lastCapture) return;
    setAnalyzing(true);
    setAnalyzeStatus('AI retry...');
    setTerminalOpen(true);
    appendSystemLog('--- Retrying analysis with Gemini API failsafe ---');
    try {
      await runConnectorGeneration(selectedIssue, lastCapture, true);
    } catch (err: unknown) {
      showToast('error', (err as Error).message);
    } finally {
      setAnalyzing(false);
      setAnalyzeStatus(null);
    }
  };

  const handleSaveConnectorEdits = async (connectorCode: string) => {
    if (!applied) return;
    const { connectorsTsDiff, connectorDiff, destructiveWarning } =
      await window.studioApi.saveConnectorEdits({
        connectorRelPath: applied.connectorRelPath,
        connectorCode,
      });
    setApplied({
      ...applied,
      connectorCode,
      connectorDiff,
      connectorsTsDiff,
      destructiveWarning,
    });
    showToast('info', `Saved changes to ${applied.connectorRelPath}.`);
  };

  const handleRevertFile = async () => {
    if (!applied) return;
    try {
      const reverted = await window.studioApi.revertConnectorFile(applied.connectorRelPath);
      setApplied({
        ...applied,
        connectorCode: reverted.connectorCode,
        connectorDiff: reverted.connectorDiff,
        connectorsTsDiff: reverted.connectorsTsDiff,
        destructiveWarning: reverted.destructiveWarning,
      });
      const nextStatus = await window.studioApi.getRepoStatus();
      setRepoStatus(nextStatus);
      showToast('info', `Reverted ${applied.connectorRelPath} to upstream/master.`);
    } catch (err: unknown) {
      showToast('error', (err as Error).message);
    }
  };

  const handleCommitFix = async () => {
    if (!selectedIssue || !applied) return;
    setCommitting(true);
    setTerminalOpen(true);
    appendSystemLog(`--- Staging & Committing #${selectedIssue.number} (${applied.branchName}) ---`);
    try {
      const committed = await window.studioApi.commitConfirmedFix({
        issue: selectedIssue,
        siteSlug: applied.generated.siteSlug,
        label: applied.generated.label,
        branchName: applied.branchName,
        connectorRelPath: applied.connectorRelPath,
        mode: applied.mode,
      });
      const [nextStatus, nextStates] = await Promise.all([
        window.studioApi.getRepoStatus(),
        window.studioApi.getIssueWorkStates(),
      ]);
      setRepoStatus(nextStatus);
      setWorkStates(nextStates);
      appendSystemLog(
        `[OK] Committed ${committed.commitSha || ''} on ${applied.branchName}: Add ${applied.generated.label} connector (closes #${selectedIssue.number})`
      );
      showToast('info', `Committed connector on branch ${applied.branchName}.`);
    } catch (err: unknown) {
      showToast('error', (err as Error).message);
    } finally {
      setCommitting(false);
    }
  };

  const committedStates = useMemo(
    () => Object.values(workStates).filter((s) => s.status === 'committed'),
    [workStates]
  );

  const handleCreatePr = async (input: {
    issueNumber: number;
    branchName: string;
    title: string;
    body: string;
    mode?: 'new' | 'update';
  }) => {
    setTerminalOpen(true);
    appendSystemLog(`--- Pushing ${input.branchName} & Opening Pull Request ---`);
    try {
      const res = await window.studioApi.createPullRequest(input);
      const nextStates = await window.studioApi.getIssueWorkStates();
      setWorkStates(nextStates);
      appendSystemLog(`[OK] Pushed ${res.headRef} -> ${res.baseRef}`);
      appendSystemLog(`[OK] Pull Request #${res.prNumber} created: ${res.prUrl}`);
      showToast('info', `Pull Request #${res.prNumber} created: ${res.prUrl}`);
      return res;
    } catch (err: unknown) {
      showToast('error', (err as Error).message);
      throw err;
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      <TopBar
        repoStatus={repoStatus}
        syncingRepo={syncingRepo}
        fetchingIssues={fetchingIssues}
        issueCount={issues.length}
        committedCount={committedStates.length}
        onSyncRepo={handleSyncRepo}
        onFetchIssues={handleFetchIssues}
        toast={toast}
        onDismissToast={() => setToast(null)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenPrModal={() => setPrModalOpen(true)}
      />

      <main className="flex-1 flex min-h-0 overflow-hidden">
        <div
          data-layout="left-center-stack"
          className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden"
        >
          <div className="flex-1 flex min-h-0 overflow-hidden">
            <IssueQueue
          issues={issues}
          selectedIssue={selectedIssue}
          workStates={workStates}
          onSelectIssue={handleSelectIssue}
        />

            <WebviewPane
          selectedIssue={selectedIssue}
          targetUrl={targetUrl}
          onUrlChange={setTargetUrl}
          analyzing={analyzing}
          analyzeStatus={analyzeStatus}
          isRetrying={diagnosing}
          existingConnector={existingConnector}
          onAnalyze={handleAnalyzeAndGenerate}
          onWebviewIdChange={setActiveWebviewId}
        />
          </div>

          <TerminalDrawer
        open={terminalOpen}
        logs={logs}
        onToggle={() => setTerminalOpen((o) => !o)}
        onClear={() => setLogs([])}
      />
        </div>

        <CodeDiffPanel
          applied={applied}
          lastCapture={lastCapture}
          workState={selectedIssue ? workStates[selectedIssue.number] : undefined}
          activeWebviewId={activeWebviewId}
          committing={committing}
          retryingGemini={analyzing}
          diagnosing={diagnosing}
          prFeedback={prFeedback}
          loadingPrFeedback={loadingPrFeedback}
          includePrFeedbackInAi={includePrFeedbackInAi}
          onToggleIncludePrFeedback={setIncludePrFeedbackInAi}
          onRefreshPrFeedback={() => {
            const prNum = selectedIssue ? workStates[selectedIssue.number]?.prNumber : undefined;
            if (selectedIssue && prNum) {
              void loadPrFeedbackForIssue(selectedIssue.number, prNum);
            }
          }}
          onSaveEdits={handleSaveConnectorEdits}
          onRetryWithGemini={handleRetryWithGemini}
          onDiagnoseAndFix={handleDiagnoseAndFix}
          onRevertFile={handleRevertFile}
          onTestLive={handleTestLive}
          onTrackChange={handleTrackChange}
          onCommitFix={handleCommitFix}
        />
      </main>

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveSettings}
      />

      <PullRequestModal
        open={prModalOpen}
        committedStates={committedStates}
        onClose={() => setPrModalOpen(false)}
        onSubmitPr={handleCreatePr}
      />
    </div>
  );
}
