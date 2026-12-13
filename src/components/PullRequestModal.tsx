import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  GitPullRequest,
  Loader2,
  X,
  CheckCircle2,
  AlertCircle,
  CheckSquare,
  Square,
  Layers,
} from 'lucide-react';
import type { CreatePrResult, IssueWorkState } from '../../shared/types';

interface PullRequestModalProps {
  open: boolean;
  committedStates: IssueWorkState[];
  onClose: () => void;
  onSubmitPr: (input: {
    issueNumber: number;
    branchName: string;
    title: string;
    body: string;
  }) => Promise<CreatePrResult>;
}

interface BatchItem {
  state: IssueWorkState;
  selected: boolean;
  status: 'idle' | 'submitting' | 'done' | 'error';
  result?: CreatePrResult;
  error?: string;
}

function buildDefaultTitle(s: IssueWorkState): string {
  return `Add ${s.label} connector`;
}

function buildDefaultBody(s: IssueWorkState): string {
  return [
    '## Summary',
    `- Added new connector for **${s.label}** (\`${s.connectorRelPath}\`).`,
    '- Registered connector entry in `src/core/connectors.ts`.',
    '- Manually verified selectors, live track/artist extraction (including track changes), and playback state against the live site.',
    '',
    `Closes #${s.issueNumber}`,
    '',
  ].join('\n');
}

export const PullRequestModal: React.FC<PullRequestModalProps> = ({
  open,
  committedStates,
  onClose,
  onSubmitPr,
}) => {
  const wasOpenRef = useRef(false);
  const [mode, setMode] = useState<'all' | 'single'>('all');
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);

  // Single-PR tab state
  const [selectedIssueNum, setSelectedIssueNum] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [submittingSingle, setSubmittingSingle] = useState(false);
  const [singleError, setSingleError] = useState<string | null>(null);
  const [singleCreatedPr, setSingleCreatedPr] = useState<CreatePrResult | null>(null);

  // Snapshot pending connectors when modal opens so creating a PR doesn't wipe results
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;

    const items: BatchItem[] = committedStates.map((state) => ({
      state,
      selected: true,
      status: 'idle',
    }));
    setBatchItems(items);
    setBatchRunning(false);
    setMode(items.length > 1 ? 'all' : 'single');

    const first = committedStates[0];
    setSingleError(null);
    setSingleCreatedPr(null);
    if (first) {
      setSelectedIssueNum(first.issueNumber);
      setTitle(buildDefaultTitle(first));
      setBody(buildDefaultBody(first));
    }
  }, [open, committedStates]);

  if (!open || batchItems.length === 0) return null;

  const selectedItem =
    batchItems.find((i) => i.state.issueNumber === selectedIssueNum) || batchItems[0];

  const pendingSelected = batchItems.filter(
    (i) => i.selected && (i.status === 'idle' || i.status === 'error')
  );
  const doneCount = batchItems.filter((i) => i.status === 'done').length;

  const toggleItem = (issueNumber: number) => {
    if (batchRunning) return;
    setBatchItems((prev) =>
      prev.map((item) =>
        item.state.issueNumber === issueNumber && item.status !== 'done'
          ? { ...item, selected: !item.selected }
          : item
      )
    );
  };

  const toggleSelectAll = () => {
    if (batchRunning) return;
    const selectable = batchItems.filter((i) => i.status !== 'done');
    const allSelected = selectable.every((i) => i.selected);
    setBatchItems((prev) =>
      prev.map((item) =>
        item.status === 'done' ? item : { ...item, selected: !allSelected }
      )
    );
  };

  const handleSubmitAll = async () => {
    const targets = batchItems.filter(
      (i) => i.selected && (i.status === 'idle' || i.status === 'error')
    );
    if (targets.length === 0) return;

    setBatchRunning(true);
    for (const target of targets) {
      const num = target.state.issueNumber;
      setBatchItems((prev) =>
        prev.map((item) =>
          item.state.issueNumber === num
            ? { ...item, status: 'submitting', error: undefined }
            : item
        )
      );

      try {
        const res = await onSubmitPr({
          issueNumber: target.state.issueNumber,
          branchName: target.state.branchName,
          title: buildDefaultTitle(target.state),
          body: buildDefaultBody(target.state),
        });
        setBatchItems((prev) =>
          prev.map((item) =>
            item.state.issueNumber === num
              ? { ...item, status: 'done', result: res, selected: false }
              : item
          )
        );
      } catch (err: unknown) {
        const msg = (err as Error).message;
        setBatchItems((prev) =>
          prev.map((item) =>
            item.state.issueNumber === num ? { ...item, status: 'error', error: msg } : item
          )
        );
      }
    }
    setBatchRunning(false);
  };

  const handleSelectSingleChange = (issueNum: number) => {
    const target = batchItems.find((i) => i.state.issueNumber === issueNum);
    if (!target) return;
    setSelectedIssueNum(issueNum);
    setSingleCreatedPr(target.result ?? null);
    setSingleError(target.error ?? null);
    setTitle(buildDefaultTitle(target.state));
    setBody(buildDefaultBody(target.state));
  };

  const handleSubmitSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem || selectedItem.status === 'done') return;

    const num = selectedItem.state.issueNumber;
    setSubmittingSingle(true);
    setSingleError(null);
    setBatchItems((prev) =>
      prev.map((item) =>
        item.state.issueNumber === num ? { ...item, status: 'submitting', error: undefined } : item
      )
    );

    try {
      const res = await onSubmitPr({
        issueNumber: num,
        branchName: selectedItem.state.branchName,
        title,
        body,
      });
      setSingleCreatedPr(res);
      setBatchItems((prev) =>
        prev.map((item) =>
          item.state.issueNumber === num
            ? { ...item, status: 'done', result: res, selected: false }
            : item
        )
      );
    } catch (err: unknown) {
      const msg = (err as Error).message;
      setSingleError(msg);
      setBatchItems((prev) =>
        prev.map((item) =>
          item.state.issueNumber === num ? { ...item, status: 'error', error: msg } : item
        )
      );
    } finally {
      setSubmittingSingle(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <GitPullRequest className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Push Fork &amp; Open Pull Requests
            </h2>
          </div>
          <button
            onClick={onClose}
            disabled={batchRunning || submittingSingle}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        {batchItems.length > 1 && (
          <div className="px-5 pt-3 shrink-0">
            <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-md border border-slate-800 text-xs">
              <button
                type="button"
                disabled={batchRunning || submittingSingle}
                onClick={() => setMode('all')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded font-medium transition ${
                  mode === 'all'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Pull Request for All ({batchItems.length})
              </button>
              <button
                type="button"
                disabled={batchRunning || submittingSingle}
                onClick={() => setMode('single')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded font-medium transition ${
                  mode === 'single'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <GitPullRequest className="w-3.5 h-3.5" />
                Single PR (Custom Text)
              </button>
            </div>
          </div>
        )}

        {mode === 'all' ? (
          <div className="p-5 flex-1 min-h-0 flex flex-col gap-4 text-xs">
            <div className="flex items-center justify-between text-slate-400">
              <span>
                Each selected connector branch will be pushed to your fork and opened as its own
                Pull Request against <code className="text-indigo-400">web-scrobbler/web-scrobbler</code>.
              </span>
              {batchItems.some((i) => i.status !== 'done') && (
                <button
                  type="button"
                  disabled={batchRunning}
                  onClick={toggleSelectAll}
                  className="shrink-0 ml-3 text-indigo-400 hover:text-indigo-300 font-medium disabled:opacity-40"
                >
                  Toggle All
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950">
              {batchItems.map((item) => (
                <div key={item.state.issueNumber} className="p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={batchRunning || item.status === 'done'}
                      onClick={() => toggleItem(item.state.issueNumber)}
                      className="flex items-center gap-2.5 text-left min-w-0 flex-1 disabled:cursor-default"
                    >
                      {item.status === 'done' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : item.status === 'submitting' ? (
                        <Loader2 className="w-4 h-4 text-indigo-400 animate-spin shrink-0" />
                      ) : item.status === 'error' ? (
                        <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      ) : item.selected ? (
                        <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-600 shrink-0" />
                      )}

                      <div className="min-w-0">
                        <div className="font-medium text-slate-100 truncate">
                          {buildDefaultTitle(item.state)}{' '}
                          <span className="font-mono text-indigo-400">
                            (#{item.state.issueNumber})
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          {item.state.branchName} · {item.state.connectorRelPath}
                        </div>
                      </div>
                    </button>

                    <div className="shrink-0">
                      {item.status === 'done' && item.result && (
                        <button
                          type="button"
                          onClick={() => window.studioApi.openExternal(item.result!.prUrl)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-600/40 text-emerald-300 font-medium"
                        >
                          PR #{item.result.prNumber}
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                      {item.status === 'submitting' && (
                        <span className="text-indigo-300 font-medium">Pushing...</span>
                      )}
                      {item.status === 'idle' && (
                        <span className="text-slate-500">
                          {item.selected ? 'Queued' : 'Skipped'}
                        </span>
                      )}
                      {item.status === 'error' && (
                        <span className="text-rose-400 font-medium">Failed</span>
                      )}
                    </div>
                  </div>

                  {item.error && (
                    <div className="ml-6 p-2 rounded bg-rose-950/60 border border-rose-800/80 text-rose-200 font-mono text-[11px] break-all select-text">
                      {item.error}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {doneCount > 0 && (
              <div className="px-3 py-2 rounded-md bg-emerald-950/50 border border-emerald-800 text-emerald-200 flex items-center justify-between">
                <span>
                  Created <strong>{doneCount}</strong> of <strong>{batchItems.length}</strong> Pull
                  Request(s).
                </span>
              </div>
            )}

            <div className="flex justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={batchRunning}
                onClick={onClose}
                className="px-3.5 py-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-40"
              >
                Close
              </button>
              {pendingSelected.length > 0 && (
                <button
                  type="button"
                  disabled={batchRunning}
                  onClick={handleSubmitAll}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-50"
                >
                  {batchRunning ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Pushing &amp; Creating PRs...
                    </>
                  ) : (
                    <>
                      <Layers className="w-3.5 h-3.5" />
                      Push &amp; Create All ({pendingSelected.length}) PRs
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmitSingle} className="p-5 space-y-4 text-xs overflow-y-auto">
            {batchItems.length > 1 && (
              <div>
                <label className="block font-medium text-slate-300 mb-1">
                  Confirmed Branch to Submit
                </label>
                <select
                  value={selectedItem.state.issueNumber}
                  onChange={(e) => handleSelectSingleChange(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-slate-200"
                >
                  {batchItems.map((i) => (
                    <option key={i.state.issueNumber} value={i.state.issueNumber}>
                      #{i.state.issueNumber} — {i.state.label} ({i.state.branchName})
                      {i.status === 'done' ? ` [PR #${i.result?.prNumber}]` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="text-[11px] font-mono text-slate-400 bg-slate-950 px-3 py-2 rounded border border-slate-800">
              Branch: <span className="text-emerald-400">{selectedItem.state.branchName}</span> →{' '}
              <span className="text-indigo-400">web-scrobbler/web-scrobbler</span>
            </div>

            <div>
              <label className="block font-medium text-slate-300 mb-1">PR Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-300 mb-1">PR Description</label>
              <textarea
                rows={7}
                required
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-slate-200 font-mono leading-relaxed focus:outline-none focus:border-indigo-500"
              />
            </div>

            {singleError && (
              <div className="p-3 rounded-md bg-rose-950/60 border border-rose-800 text-rose-200 select-text break-all">
                {singleError}
              </div>
            )}

            {singleCreatedPr && (
              <div className="p-3 rounded-md bg-emerald-950/60 border border-emerald-700 text-emerald-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Pull Request #{singleCreatedPr.prNumber} created!</span>
                </div>
                <button
                  type="button"
                  onClick={() => window.studioApi.openExternal(singleCreatedPr.prUrl)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                >
                  Open on GitHub
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            )}

            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                disabled={submittingSingle}
                onClick={onClose}
                className="px-3.5 py-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                Close
              </button>
              {!singleCreatedPr && (
                <button
                  type="submit"
                  disabled={submittingSingle}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-50"
                >
                  {submittingSingle ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Pushing &amp; Creating PR...
                    </>
                  ) : (
                    <>
                      <GitPullRequest className="w-3.5 h-3.5" />
                      Push &amp; Create Pull Request
                    </>
                  )}
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
