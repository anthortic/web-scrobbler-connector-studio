import React, { useEffect, useRef, useState } from 'react';
import {
  Save,
  CheckSquare,
  Square,
  GitBranch,
  FileCode2,
  GitCompare,
  Info,
  Loader2,
  Radio,
  RefreshCw,
  Wrench,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';
import type {
  AppliedConnectorResult,
  DomCaptureResult,
  IssueWorkState,
  LiveSelectorTestResult,
  PrFeedbackSummary,
} from '../../shared/types';
import { PrFeedbackCard } from './PrFeedbackCard';

interface TrackChangeEntry {
  artist: string | null;
  track: string | null;
  isPlaying: boolean | null;
  at: string;
}

interface CodeDiffPanelProps {
  applied: AppliedConnectorResult | null;
  lastCapture: DomCaptureResult | null;
  workState: IssueWorkState | undefined;
  activeWebviewId: number | null;
  committing: boolean;
  retryingGemini: boolean;
  diagnosing: boolean;
  prFeedback?: PrFeedbackSummary | null;
  loadingPrFeedback?: boolean;
  includePrFeedbackInAi?: boolean;
  onToggleIncludePrFeedback?: (next: boolean) => void;
  onRefreshPrFeedback?: () => void;
  onSaveEdits: (code: string) => Promise<void>;
  onRetryWithGemini: () => void;
  onDiagnoseAndFix: (params: {
    code: string;
    liveTest: LiveSelectorTestResult | null;
    userHint?: string;
  }) => Promise<void>;
  onRevertFile: () => Promise<void>;
  onTestLive: (code: string) => Promise<LiveSelectorTestResult | null>;
  onTrackChange: (res: LiveSelectorTestResult) => void;
  onCommitFix: () => void;
}

export const CodeDiffPanel: React.FC<CodeDiffPanelProps> = ({
  applied,
  lastCapture,
  workState,
  activeWebviewId,
  committing,
  retryingGemini,
  diagnosing,
  prFeedback,
  loadingPrFeedback,
  includePrFeedbackInAi,
  onToggleIncludePrFeedback,
  onRefreshPrFeedback,
  onSaveEdits,
  onRetryWithGemini,
  onDiagnoseAndFix,
  onRevertFile,
  onTestLive,
  onTrackChange,
  onCommitFix,
}) => {
  const [tab, setTab] = useState<'code' | 'connectorDiff' | 'diff' | 'capture'>('code');
  const [ackDestructive, setAckDestructive] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [draftCode, setDraftCode] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmedCheck, setConfirmedCheck] = useState(false);

  const [autoWatch, setAutoWatch] = useState(true);
  const [testingLive, setTestingLive] = useState(false);
  const [liveTest, setLiveTest] = useState<LiveSelectorTestResult | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [trackHistory, setTrackHistory] = useState<TrackChangeEntry[]>([]);
  const [justChanged, setJustChanged] = useState(false);
  const [diagnoseHint, setDiagnoseHint] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [pushingPrUpdate, setPushingPrUpdate] = useState(false);

  const inFlightRef = useRef(false);
  const lastTrackKeyRef = useRef<string>('');
  const draftCodeRef = useRef(draftCode);
  const onTestLiveRef = useRef(onTestLive);
  const onTrackChangeRef = useRef(onTrackChange);

  draftCodeRef.current = draftCode;
  onTestLiveRef.current = onTestLive;
  onTrackChangeRef.current = onTrackChange;

  useEffect(() => {
    setDraftCode(applied?.connectorCode ?? '');
    setDirty(false);
    setLiveTest(null);
    setLastCheckedAt(null);
    setTrackHistory([]);
    lastTrackKeyRef.current = '';
    setAckDestructive(false);
    setConfirmedCheck(workState?.status === 'committed' || workState?.status === 'pr_opened');
  }, [applied, workState?.status]);

  const runLiveCheck = async (showSpinner: boolean) => {
    if (!applied || activeWebviewId === null || !draftCodeRef.current.trim()) return;
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (showSpinner) setTestingLive(true);

    try {
      const res = await onTestLiveRef.current(draftCodeRef.current);
      if (res) {
        setLiveTest(res);
        setLastCheckedAt(new Date().toLocaleTimeString());

        const key = `${res.artist || ''}|||${res.track || ''}`;
        if ((res.artist || res.track) && key !== lastTrackKeyRef.current) {
          const isSubsequentChange = lastTrackKeyRef.current !== '';
          lastTrackKeyRef.current = key;
          setTrackHistory((prev) => [
            {
              artist: res.artist,
              track: res.track,
              isPlaying: res.isPlaying,
              at: new Date().toLocaleTimeString(),
            },
            ...prev.slice(0, 4),
          ]);
          onTrackChangeRef.current(res);
          if (isSubsequentChange) {
            setJustChanged(true);
            setTimeout(() => setJustChanged(false), 3000);
          }
        }
      }
    } finally {
      inFlightRef.current = false;
      if (showSpinner) setTestingLive(false);
    }
  };

  // Auto-run immediately when connector loads or code is edited (debounced), then poll every 2s
  useEffect(() => {
    if (!applied || activeWebviewId === null) return;

    const initialTimer = setTimeout(() => {
      void runLiveCheck(false);
    }, 350);

    if (!autoWatch) {
      return () => clearTimeout(initialTimer);
    }

    const interval = setInterval(() => {
      void runLiveCheck(false);
    }, 2000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [applied, activeWebviewId, draftCode, autoWatch]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveEdits(draftCode);
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  const renderLiveCheckCard = () => (
    <div className="px-3 py-2.5 border-b border-slate-800 bg-slate-950/95 text-[11px] space-y-2 shrink-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Radio
            className={`w-3.5 h-3.5 shrink-0 ${
              applied && autoWatch && activeWebviewId !== null
                ? 'text-emerald-400 animate-pulse'
                : 'text-cyan-400'
            }`}
          />
          <span className="font-semibold text-cyan-300 truncate">
            Live In-Pane Selector Check
          </span>
          {justChanged && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-medium">
              Song changed
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setAutoWatch((v) => !v)}
            className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition ${
              autoWatch
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-800 border-slate-700 text-slate-400'
            }`}
            title="Toggle automatic song-change polling (every 2s)"
          >
            {autoWatch ? 'Auto: ON' : 'Auto: OFF'}
          </button>
          <button
            type="button"
            disabled={!applied || activeWebviewId === null || testingLive}
            onClick={() => void runLiveCheck(true)}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-cyan-600/25 hover:bg-cyan-600/40 text-cyan-200 border border-cyan-500/40 disabled:opacity-40"
            title="Run selector check now"
          >
            <RefreshCw className={`w-2.5 h-2.5 ${testingLive ? 'animate-spin' : ''}`} />
            Test Live
          </button>
        </div>
      </div>

      {!applied ? (
        <div className="text-slate-500 leading-relaxed">
          Waiting for a generated connector. Start playing music in the left browser pane and click{' '}
          <strong className="text-slate-300">Analyze &amp; Generate</strong> to monitor live Artist,
          Track, and song changes here.
        </div>
      ) : !liveTest ? (
        <div className="text-slate-400 flex items-center gap-1.5">
          <Loader2 className="w-3 h-3 animate-spin text-cyan-400" />
          Reading live selectors from browser pane...
        </div>
      ) : (
        <>
          <div className="flex items-start gap-2.5">
            {liveTest.trackArt && (
              <img
                src={liveTest.trackArt}
                alt="Track artwork"
                className="w-11 h-11 rounded object-cover border border-slate-800 shrink-0 bg-slate-900"
              />
            )}
            <div className="flex-1 min-w-0 space-y-0.5 font-mono">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={
                    liveTest.isPlaying === true
                      ? 'text-emerald-400 font-sans font-semibold'
                      : liveTest.isPlaying === false
                        ? 'text-amber-400 font-sans font-semibold'
                        : 'text-slate-400 font-sans'
                  }
                >
                  {liveTest.isPlaying === true
                    ? '● Playing'
                    : liveTest.isPlaying === false
                      ? '❚❚ Paused'
                      : '○ State unknown'}
                </span>
                <div className="flex items-center gap-2 text-[10px] font-sans">
                  <span className={liveTest.playerFound ? 'text-emerald-400' : 'text-rose-400'}>
                    {liveTest.playerFound ? 'Player OK' : 'Player missing'}
                  </span>
                  {lastCheckedAt && <span className="text-slate-500">{lastCheckedAt}</span>}
                </div>
              </div>

              <div className="text-slate-200 truncate">
                <span className="text-slate-500">Artist: </span>
                <span className="text-emerald-300">{liveTest.artist || '—'}</span>
              </div>
              <div className="text-slate-200 truncate">
                <span className="text-slate-500">Track:  </span>
                <span className="text-indigo-300">{liveTest.track || '—'}</span>
              </div>
              {liveTest.album && (
                <div className="text-slate-300 truncate">
                  <span className="text-slate-500">Album:  </span>
                  <span>{liveTest.album}</span>
                </div>
              )}
              {(liveTest.currentTime || liveTest.duration) && (
                <div className="text-slate-400 text-[10px]">
                  Time: {liveTest.currentTime || '—'} / {liveTest.duration || '—'}
                </div>
              )}
            </div>
          </div>

          {liveTest.warnings.length > 0 && (
            <div className="text-amber-400 text-[10px] bg-amber-950/30 border border-amber-900/50 rounded px-2 py-1">
              {liveTest.warnings.join(' · ')}
            </div>
          )}

          {trackHistory.length > 0 && (
            <div data-slot="compact-track-history" className="pt-1 border-t border-slate-800/70">
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="text-[10px] text-slate-400 hover:text-slate-200 font-medium"
              >
                {showHistory
                  ? `Hide track history (${trackHistory.length})`
                  : `Detected tracks (${trackHistory.length}) — click to view`}
              </button>
              {showHistory && (
                <div className="mt-1 max-h-20 overflow-y-auto space-y-0.5 font-mono text-[10px]">
                  {trackHistory.map((item, idx) => (
                    <div
                      key={`${item.at}-${idx}`}
                      className={`flex items-center justify-between gap-2 truncate ${
                        idx === 0 ? 'text-slate-200' : 'text-slate-500'
                      }`}
                    >
                      <span className="truncate">
                        {item.artist || '?'} — {item.track || '?'}
                      </span>
                      <span className="shrink-0 text-slate-600">{item.at}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );

  if (!applied) {
    return (
      <aside className="w-[480px] shrink-0 border-l border-slate-800 bg-slate-900/50 flex flex-col min-h-0">
        {renderLiveCheckCard()}
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-500">
          <FileCode2 className="w-10 h-10 mb-3 text-slate-700" />
          <h2 className="text-sm font-medium text-slate-300">Generated Connector Preview</h2>
          <p className="text-xs text-slate-500 mt-1.5 max-w-xs leading-relaxed">
            Start playing music in the browser pane and click{' '}
            <strong className="text-slate-300">I&apos;m Playing Music — Analyze &amp; Generate</strong>{' '}
            to scaffold the connector and watch live track detection above.
          </p>
        </div>
      </aside>
    );
  }

  const alreadyCommitted = workState?.status === 'committed' || workState?.status === 'pr_opened';

  return (
    <aside className="w-[480px] shrink-0 border-l border-slate-800 bg-slate-900/70 flex flex-col min-h-0">
      {/* Always-visible Live In-Pane Selector Check */}
      {renderLiveCheckCard()}

      {/* Always-visible Unified Custom AI Feedback & Diagnose Bar */}
      <div
        data-slot="unified-ai-feedback-bar"
        className="px-3 py-2 border-b border-slate-800 bg-slate-900/90 space-y-1.5 shrink-0"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (diagnosing) return;
            await onDiagnoseAndFix({
              code: draftCode,
              liveTest,
              userHint:
                diagnoseHint.trim() ||
                (prFeedback && (includePrFeedbackInAi ?? true)
                  ? 'Address all GitHub Pull Request feedback and failing CI checks.'
                  : undefined),
            });
            setDiagnoseHint('');
          }}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            disabled={diagnosing}
            value={diagnoseHint}
            onChange={(e) => setDiagnoseHint(e.target.value)}
            placeholder="Custom feedback for AI (e.g. Artist is X, Track is Y) — Enter"
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-slate-950 border border-slate-800 text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={diagnosing}
            className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition"
          >
            {diagnosing ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" />
                Diagnosing...
              </>
            ) : (
              <>
                <Wrench className="w-3 h-3" />
                Diagnose &amp; Fix
              </>
            )}
          </button>
        </form>

        {(prFeedback || diagnosing) && (
          <div className="flex items-center justify-between gap-2 text-[10px]">
            {prFeedback ? (
              <label className="inline-flex items-center gap-1.5 text-slate-400 hover:text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includePrFeedbackInAi ?? true}
                  onChange={(e) => onToggleIncludePrFeedback?.(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                />
                Include PR #{prFeedback.prNumber} comments &amp; CI checks
              </label>
            ) : (
              <span />
            )}
            {diagnosing && (
              <span className="text-indigo-300 inline-flex items-center gap-1 animate-pulse">
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                Waiting for Gemini...
              </span>
            )}
          </div>
        )}
      </div>

      <PrFeedbackCard
        branchName={applied.branchName}
        connectorRelPath={applied.connectorRelPath}
        feedback={prFeedback ?? null}
        loading={Boolean(loadingPrFeedback)}
        diagnosing={diagnosing}
        includeInAi={includePrFeedbackInAi ?? true}
        onToggleIncludeInAi={(v) => onToggleIncludePrFeedback?.(v)}
        onRefresh={() => onRefreshPrFeedback?.()}
        onFixWithAi={() =>
          void onDiagnoseAndFix({
            code: draftCode,
            liveTest,
            userHint:
              diagnoseHint.trim() ||
              'Address all GitHub Pull Request maintainer review comments and failing CI checks.',
          })
        }
      />

      {/* Header & Branch */}
      <div className="px-3 py-2.5 border-b border-slate-800 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-100 truncate">
              {applied.connectorRelPath}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 font-mono truncate">
              <GitBranch className="w-3 h-3 shrink-0" />
              <span className="truncate">{applied.branchName}</span>
              {applied.mode === 'update' && (
                <span className="shrink-0 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 font-sans text-[10px] font-medium">
                  Update
                </span>
              )}
              {applied.generated.source === 'local' ? (
                <span className="shrink-0 px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-sans text-[10px] font-medium">
                  Local {applied.generated.confidence ?? ''}%
                </span>
              ) : (
                <span className="shrink-0 px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 font-sans text-[10px] font-medium">
                  Gemini
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {applied.generated.source === 'local' && lastCapture && (
              <button
                type="button"
                onClick={onRetryWithGemini}
                disabled={retryingGemini}
                title="Re-analyze this same DOM snapshot using the Gemini API failsafe"
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded text-xs font-medium bg-violet-600/25 hover:bg-violet-600/40 text-violet-200 border border-violet-500/40 disabled:opacity-50"
              >
                {retryingGemini ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Retry w/ Gemini'}
              </button>
            )}

            {dirty && (
              <button
                onClick={handleSave}
                disabled={saving}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save'}
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-md border border-slate-800">
          <button
            onClick={() => setTab('code')}
            className={`flex-1 inline-flex items-center justify-center gap-1 py-1 rounded text-xs font-medium transition ${
              tab === 'code'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            Connector .ts
          </button>
          <button
            onClick={() => setTab('connectorDiff')}
            className={`flex-1 inline-flex items-center justify-center gap-1 py-1 rounded text-xs font-medium transition ${
              tab === 'connectorDiff'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            File Diff
          </button>
          <button
            onClick={() => setTab('diff')}
            className={`flex-1 inline-flex items-center justify-center gap-1 py-1 rounded text-xs font-medium transition ${
              tab === 'diff'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            Registry
          </button>
          <button
            onClick={() => setTab('capture')}
            className={`flex-1 inline-flex items-center justify-center gap-1 py-1 rounded text-xs font-medium transition ${
              tab === 'capture'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Info className="w-3.5 h-3.5" />
            Analysis
          </button>
        </div>
      </div>

      {applied.destructiveWarning?.isDestructive && (
        <div className="px-3 py-2 border-b border-rose-800 bg-rose-950/75 text-[11px] text-rose-100 space-y-1.5 shrink-0">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-semibold text-rose-300">
                Warning: Existing Connector Logic Was Deleted
              </div>
              <p className="text-rose-200/90 leading-snug">
                {applied.destructiveWarning.summary}
              </p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pl-6">
            <button
              type="button"
              onClick={() => setTab('connectorDiff')}
              className="text-rose-200 underline hover:text-white"
            >
              Inspect File Diff
            </button>
            <button
              type="button"
              disabled={reverting}
              onClick={async () => {
                setReverting(true);
                try {
                  await onRevertFile();
                } finally {
                  setReverting(false);
                }
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-900 hover:bg-rose-800 border border-rose-700 text-rose-100 font-medium disabled:opacity-50"
            >
              <RotateCcw className="w-3 h-3" />
              {reverting ? 'Reverting...' : 'Revert to upstream'}
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
        {tab === 'code' && (
          <textarea
            value={draftCode}
            onChange={(e) => {
              setDraftCode(e.target.value);
              setDirty(true);
            }}
            spellCheck={false}
            className="flex-1 w-full p-3 bg-slate-950 text-slate-200 font-mono text-xs leading-relaxed resize-none focus:outline-none"
          />
        )}

        {tab === 'connectorDiff' && (
          <pre className="flex-1 overflow-auto p-3 bg-slate-950 font-mono text-xs leading-relaxed">
            {(applied.connectorDiff || 'No diff against upstream/master (new untracked file).')
              .split('\n')
              .map((line, i) => {
                let color = 'text-slate-300';
                if (line.startsWith('+') && !line.startsWith('+++'))
                  color = 'text-emerald-400 bg-emerald-950/40';
                else if (line.startsWith('-') && !line.startsWith('---'))
                  color = 'text-rose-400 bg-rose-950/40';
                else if (line.startsWith('@@')) color = 'text-cyan-400';
                return (
                  <div key={i} className={color}>
                    {line}
                  </div>
                );
              })}
          </pre>
        )}

        {tab === 'diff' && (
          <pre className="flex-1 overflow-auto p-3 bg-slate-950 font-mono text-xs leading-relaxed">
            {(applied.connectorsTsDiff || 'No diff detected in src/core/connectors.ts')
              .split('\n')
              .map((line, i) => {
                let color = 'text-slate-300';
                if (line.startsWith('+') && !line.startsWith('+++'))
                  color = 'text-emerald-400 bg-emerald-950/40';
                else if (line.startsWith('-') && !line.startsWith('---'))
                  color = 'text-rose-400 bg-rose-950/40';
                else if (line.startsWith('@@')) color = 'text-cyan-400';
                return (
                  <div key={i} className={color}>
                    {line}
                  </div>
                );
              })}
          </pre>
        )}

        {tab === 'capture' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
            <div className="p-2.5 rounded bg-violet-950/30 border border-violet-800/60 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-violet-300">Send Analysis Back for AI Diagnosis &amp; Fix</span>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (diagnosing) return;
                  await onDiagnoseAndFix({
                    code: draftCode,
                    liveTest,
                    userHint: diagnoseHint.trim() || undefined,
                  });
                  setDiagnoseHint('');
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  disabled={diagnosing}
                  value={diagnoseHint}
                  onChange={(e) => setDiagnoseHint(e.target.value)}
                  placeholder="Optional hint (e.g. Artist is 'X', Track is 'Y') — press Enter"
                  className="flex-1 px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-violet-500 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={diagnosing}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-50"
                >
                  {diagnosing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Diagnosing...
                    </>
                  ) : (
                    <>
                      <Wrench className="w-3.5 h-3.5" />
                      Diagnose &amp; Fix
                    </>
                  )}
                </button>
              </form>
              {diagnosing && (
                <div className="text-[11px] text-violet-300 flex items-center gap-1.5 animate-pulse">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Sending hint &amp; live DOM to Gemini — waiting for response (see Logs &amp; Output)...
                </div>
              )}
            </div>

            {applied.generated.diagnosis && (
              <div className="p-2.5 rounded bg-emerald-950/30 border border-emerald-800/60">
                <div className="font-semibold text-emerald-400 mb-1">AI Diagnosis &amp; Fix Applied</div>
                <p className="text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {applied.generated.diagnosis}
                </p>
              </div>
            )}

            <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
              <div className="font-semibold text-indigo-400 mb-1">Detected Selectors</div>
              <p className="text-slate-300 whitespace-pre-wrap leading-relaxed">
                {applied.generated.detectedSelectorsSummary}
              </p>
            </div>
            <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
              <div className="font-semibold text-amber-400 mb-1">Notes</div>
              <p className="text-slate-300 whitespace-pre-wrap leading-relaxed">
                {applied.generated.notes}
              </p>
            </div>
            {lastCapture && (
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800 space-y-1 font-mono text-[11px] text-slate-400">
                <div className="font-sans font-semibold text-slate-300 text-xs mb-1">
                  Captured Telemetry
                </div>
                <div>URL: {lastCapture.url}</div>
                <div>Title: {lastCapture.title}</div>
                <div>DOM Snapshot: {(lastCapture.htmlByteLength / 1024).toFixed(1)} KB</div>
                <div>Media Elements: {lastCapture.mediaElements.length}</div>
                <div>
                  MediaSession:{' '}
                  {lastCapture.mediaSession?.title
                    ? `${lastCapture.mediaSession.artist} — ${lastCapture.mediaSession.title}`
                    : 'Not populated'}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="p-3 border-t border-slate-800 bg-slate-900 space-y-2.5 shrink-0">
        <button
          type="button"
          disabled={alreadyCommitted}
          onClick={() => setConfirmedCheck((v) => !v)}
          className="w-full flex items-center gap-2 text-left text-xs text-slate-200 hover:text-white disabled:opacity-60"
        >
          {confirmedCheck ? (
            <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <Square className="w-4 h-4 text-slate-500 shrink-0" />
          )}
          <span>
            Confirm Fix Works — verified live track detection for{' '}
            <strong className="text-slate-100">{applied.generated.label}</strong>
          </span>
        </button>

        {applied.destructiveWarning?.isDestructive && !alreadyCommitted && (
          <button
            type="button"
            onClick={() => setAckDestructive((v) => !v)}
            className="w-full flex items-center gap-2 text-left text-[11px] text-rose-300 hover:text-rose-200"
          >
            {ackDestructive ? (
              <CheckSquare className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            ) : (
              <Square className="w-3.5 h-3.5 text-rose-500 shrink-0" />
            )}
            <span>I inspected File Diff and confirm the deletions are intentional</span>
          </button>
        )}

        {workState?.status === 'pr_opened' && workState.prNumber ? (
          <button
            type="button"
            disabled={pushingPrUpdate || committing}
            onClick={async () => {
              setPushingPrUpdate(true);
              try {
                if (dirty) {
                  await onSaveEdits(draftCode);
                  setDirty(false);
                }
                await window.studioApi.pushPrUpdate({
                  issueNumber: workState.issueNumber,
                  branchName: applied.branchName,
                  connectorRelPath: applied.connectorRelPath,
                  label: applied.generated.label,
                  prNumber: workState.prNumber!,
                });
                onRefreshPrFeedback?.();
              } finally {
                setPushingPrUpdate(false);
              }
            }}
            className="w-full py-2 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 transition"
          >
            {pushingPrUpdate ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Committing &amp; Pushing to PR #{workState.prNumber}...
              </>
            ) : (
              `Commit & Push Update to PR #${workState.prNumber}`
            )}
          </button>
        ) : (
          <button
          onClick={onCommitFix}
          disabled={
            !confirmedCheck ||
            committing ||
            alreadyCommitted ||
            dirty ||
            (Boolean(applied.destructiveWarning?.isDestructive) && !ackDestructive)
          }
          className="w-full py-2 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 transition"
        >
          {committing ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Committing locally...
            </>
          ) : alreadyCommitted ? (
            `Committed (${workState?.commitSha || 'done'}) — Ready for PR`
          ) : dirty ? (
            'Save code edits before committing'
          ) : (
            `Stage & Commit: ${applied.mode === 'update' ? 'Update' : 'Add'} ${applied.generated.label} connector`
          )}
        </button>
        )}
      </div>
    </aside>
  );
};
