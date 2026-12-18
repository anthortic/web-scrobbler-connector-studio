import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, GitPullRequest, Loader2, X, CheckCircle2 } from 'lucide-react';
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
    mode?: 'new' | 'update';
  }) => Promise<CreatePrResult>;
}

function buildDefaultTitle(s: IssueWorkState): string {
  return s.mode === 'update' ? `Update ${s.label} connector` : `Add ${s.label} connector`;
}

function buildDefaultBody(s: IssueWorkState): string {
  if (s.mode === 'update') {
    return [
      '## Summary',
      `- Updated existing **${s.label}** connector (\`${s.connectorRelPath}\`) additively while preserving existing player support.`,
      '- Manually verified selectors, live track/artist extraction (including track changes), and playback state against the live site.',
      '',
      `Closes #${s.issueNumber}`,
      '',
    ].join('\n');
  }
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
  const [items, setItems] = useState<IssueWorkState[]>([]);
  const [selectedIssueNum, setSelectedIssueNum] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdPr, setCreatedPr] = useState<CreatePrResult | null>(null);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;

    setItems(committedStates);
    setError(null);
    setCreatedPr(null);
    const first = committedStates[0];
    if (first) {
      setSelectedIssueNum(first.issueNumber);
      setTitle(buildDefaultTitle(first));
      setBody(buildDefaultBody(first));
    }
  }, [open, committedStates]);

  if (!open || items.length === 0) return null;

  const selectedState =
    items.find((s) => s.issueNumber === selectedIssueNum) || items[0];

  const handleSelectChange = (issueNum: number) => {
    const target = items.find((s) => s.issueNumber === issueNum);
    if (!target) return;
    setSelectedIssueNum(issueNum);
    setCreatedPr(null);
    setError(null);
    setTitle(buildDefaultTitle(target));
    setBody(buildDefaultBody(target));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedState || createdPr) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await onSubmitPr({
        issueNumber: selectedState.issueNumber,
        branchName: selectedState.branchName,
        title,
        body,
        mode: selectedState.mode,
      });
      setCreatedPr(res);
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <GitPullRequest className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Push Fork &amp; Open Pull Request (Single Isolated PR)
            </h2>
          </div>
          <button
            onClick={onClose}
            disabled={submitting}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {items.length > 1 && (
            <div>
              <label className="block font-medium text-slate-300 mb-1">
                Select Committed Branch to Submit
              </label>
              <select
                value={selectedState.issueNumber}
                onChange={(e) => handleSelectChange(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-slate-200"
              >
                {items.map((s) => (
                  <option key={s.issueNumber} value={s.issueNumber}>
                    #{s.issueNumber} — {s.label} ({s.branchName})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="text-[11px] font-mono text-slate-400 bg-slate-950 px-3 py-2 rounded border border-slate-800">
            Branch: <span className="text-emerald-400">{selectedState.branchName}</span> →{' '}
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

          {error && (
            <div className="p-3 rounded-md bg-rose-950/60 border border-rose-800 text-rose-200 select-text break-all">
              {error}
            </div>
          )}

          {createdPr && (
            <div className="p-3 rounded-md bg-emerald-950/60 border border-emerald-700 text-emerald-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Pull Request #{createdPr.prNumber} created!</span>
              </div>
              <button
                type="button"
                onClick={() => window.studioApi.openExternal(createdPr.prUrl)}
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
              disabled={submitting}
              onClick={onClose}
              className="px-3.5 py-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300"
            >
              Close
            </button>
            {!createdPr && (
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-50"
              >
                {submitting ? (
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
      </div>
    </div>
  );
};
