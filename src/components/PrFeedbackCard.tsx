import React, { useEffect, useState } from 'react';
import {
  GitPullRequest,
  ExternalLink,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  MessageSquare,
  Loader2,
} from 'lucide-react';
import type { PrCategoryLabel, PrFeedbackSummary, PrVersionLabel } from '../../shared/types';

interface PrFeedbackCardProps {
  feedback: PrFeedbackSummary | null;
  loading: boolean;
  diagnosing: boolean;
  includeInAi: boolean;
  onToggleIncludeInAi: (next: boolean) => void;
  onRefresh: () => void;
  onFixWithAi: () => void;
  branchName?: string;
  connectorRelPath?: string;
}

export const PrFeedbackCard: React.FC<PrFeedbackCardProps> = ({
  feedback,
  loading,
  diagnosing,
  onRefresh,
  branchName,
  connectorRelPath,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [fixingFormat, setFixingFormat] = useState(false);

  const isFixBranch = Boolean(branchName && /^fix\//i.test(branchName));
  const [categoryLabel, setCategoryLabel] = useState<PrCategoryLabel>(
    isFixBranch ? 'fixed-connector' : 'new-connector'
  );
  const [versionLabel, setVersionLabel] = useState<PrVersionLabel>(
    isFixBranch ? 'patch-change' : 'minor-change'
  );
  const [applyingLabels, setApplyingLabels] = useState(false);
  const [labelNotice, setLabelNotice] = useState<{
    kind: 'ok' | 'info' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    setExpanded(false);
    setCategoryLabel(isFixBranch ? 'fixed-connector' : 'new-connector');
    setVersionLabel(isFixBranch ? 'patch-change' : 'minor-change');
    setLabelNotice(null);
  }, [feedback?.prNumber, isFixBranch]);

  const failedChecks = (feedback?.checks || []).filter(
    (c) =>
      c.conclusion &&
      c.conclusion !== 'success' &&
      c.conclusion !== 'neutral' &&
      c.conclusion !== 'skipped'
  );
  const hasLintFailure = failedChecks.some((c) => /prettier|lint/i.test(c.name));
  const passedChecks = (feedback?.checks || []).filter((c) => c.conclusion === 'success');
  const totalFeedbackItems =
    (feedback?.reviews.length || 0) +
    (feedback?.inlineComments.length || 0) +
    (feedback?.issueComments.length || 0);

  if (!feedback && !loading) return null;

  return (
    <div className="border-b border-slate-800 bg-slate-900/80 text-[11px] shrink-0">
      {/* Compact single-line PR status bar */}
      <div
        onClick={() => setExpanded((e) => !e)}
        className="px-3 py-1.5 flex items-center justify-between gap-2 cursor-pointer select-none hover:bg-slate-800/50 transition"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GitPullRequest className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          {loading && !feedback ? (
            <span className="text-slate-400 inline-flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              Loading PR feedback...
            </span>
          ) : feedback ? (
            <>
              <span className="font-medium text-slate-200 shrink-0">
                PR #{feedback.prNumber}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                  feedback.merged
                    ? 'bg-purple-500/15 text-purple-300'
                    : feedback.state === 'open'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                }`}
              >
                {feedback.merged ? 'Merged' : feedback.state}
              </span>
              {failedChecks.length > 0 && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] shrink-0">
                  <XCircle className="w-2.5 h-2.5" />
                  {failedChecks.length} CI
                </span>
              )}
              {totalFeedbackItems > 0 && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 text-[10px] shrink-0">
                  <MessageSquare className="w-2.5 h-2.5" />
                  {totalFeedbackItems}
                </span>
              )}
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {feedback && hasLintFailure && branchName && connectorRelPath && (
            <button
              type="button"
              disabled={fixingFormat || diagnosing}
              onClick={async (e) => {
                e.stopPropagation();
                setFixingFormat(true);
                setLabelNotice(null);
                setExpanded(true);
                try {
                  const res = await window.studioApi.fixPrFormatting({
                    branchName,
                    connectorRelPath,
                  });
                  setLabelNotice({ kind: res.pushed ? 'ok' : 'info', text: res.message });
                  if (res.pushed) onRefresh();
                } catch (err: unknown) {
                  setLabelNotice({ kind: 'err', text: (err as Error).message });
                } finally {
                  setFixingFormat(false);
                }
              }}
              title="Run Prettier --write, verify --check, commit, and push to update this PR"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-600/40 text-emerald-300 disabled:opacity-50"
            >
              {fixingFormat ? (
                <>
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  Formatting...
                </>
              ) : (
                'Format & Push'
              )}
            </button>
          )}
          {feedback && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void window.studioApi.openExternal(feedback.htmlUrl);
                }}
                title="Open PR on GitHub"
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100"
              >
                <ExternalLink className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={(e) => {
                  e.stopPropagation();
                  onRefresh();
                }}
                title="Refresh PR feedback from GitHub"
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100 disabled:opacity-40"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </>
          )}
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          )}
        </div>
      </div>

      {expanded && feedback && (
        <div className="px-3 pb-2.5 pt-2 space-y-2 max-h-56 overflow-y-auto border-t border-slate-800/80 bg-slate-950/70">
          {/* CI Checks */}
          {feedback.checks.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] font-medium text-slate-400">
                CI Checks ({passedChecks.length}/{feedback.checks.length} passed)
              </div>
              <div className="flex flex-wrap gap-1">
                {feedback.checks.map((c, idx) => {
                  const ok = c.conclusion === 'success';
                  const bad =
                    c.conclusion &&
                    c.conclusion !== 'success' &&
                    c.conclusion !== 'neutral' &&
                    c.conclusion !== 'skipped';
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => c.htmlUrl && void window.studioApi.openExternal(c.htmlUrl)}
                      title={c.summary || c.title || c.name}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border ${
                        bad
                          ? 'bg-rose-950/50 border-rose-800/80 text-rose-200 hover:bg-rose-900/60'
                          : ok
                            ? 'bg-emerald-950/30 border-emerald-900/70 text-emerald-300'
                            : 'bg-slate-900 border-slate-800 text-slate-300'
                      }`}
                    >
                      {bad ? (
                        <XCircle className="w-2.5 h-2.5 text-rose-400" />
                      ) : ok ? (
                        <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="w-2.5 h-2.5 text-amber-400" />
                      )}
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Compact PR Labels row */}
          <div className="flex items-center gap-1.5 pt-1 border-t border-slate-800/70">
            <select
              value={categoryLabel}
              onChange={(e) => setCategoryLabel(e.target.value as PrCategoryLabel)}
              className="flex-1 px-1.5 py-1 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300"
            >
              <option value="new-connector">new-connector</option>
              <option value="fixed-connector">fixed-connector</option>
              <option value="updated">updated</option>
              <option value="core-fix">core-fix</option>
              <option value="new-feature">new-feature</option>
              <option value="maintenance">maintenance</option>
            </select>
            <select
              value={versionLabel}
              onChange={(e) => setVersionLabel(e.target.value as PrVersionLabel)}
              className="flex-1 px-1.5 py-1 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300"
            >
              <option value="minor-change">minor-change</option>
              <option value="patch-change">patch-change</option>
              <option value="major-change">major-change</option>
            </select>
            <button
              type="button"
              disabled={applyingLabels}
              onClick={async () => {
                setApplyingLabels(true);
                setLabelNotice(null);
                try {
                  const res = await window.studioApi.applyPrLabels({
                    prNumber: feedback.prNumber,
                    categoryLabel,
                    versionLabel,
                  });
                  setLabelNotice({ kind: res.applied ? 'ok' : 'info', text: res.message });
                  if (res.applied) onRefresh();
                } catch (err: unknown) {
                  setLabelNotice({ kind: 'err', text: (err as Error).message });
                } finally {
                  setApplyingLabels(false);
                }
              }}
              className="shrink-0 px-2 py-1 rounded text-[10px] font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 disabled:opacity-50"
            >
              {applyingLabels ? 'Saving...' : 'Set Labels'}
            </button>
          </div>

          {labelNotice && (
            <div
              className={`text-[10px] leading-snug ${
                labelNotice.kind === 'ok'
                  ? 'text-emerald-300'
                  : labelNotice.kind === 'err'
                    ? 'text-rose-300'
                    : 'text-amber-300'
              }`}
            >
              {labelNotice.text}
            </div>
          )}

          {/* Maintainer Reviews & Comments */}
          {feedback.reviews.map((r, idx) => (
            <div
              key={`rev-${idx}`}
              className={`p-2 rounded border space-y-0.5 ${
                r.state === 'CHANGES_REQUESTED'
                  ? 'bg-amber-950/30 border-amber-800/60 text-amber-100'
                  : 'bg-slate-900/80 border-slate-800 text-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-medium text-indigo-300">@{r.author}</span>
                <span className="font-mono uppercase text-[9px] text-amber-300">{r.state}</span>
              </div>
              {r.body && <p className="whitespace-pre-wrap leading-relaxed">{r.body}</p>}
            </div>
          ))}

          {feedback.inlineComments.map((c, idx) => (
            <div
              key={`inl-${idx}`}
              className="p-2 rounded bg-slate-900/80 border border-slate-800 space-y-1 text-slate-200"
            >
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="font-mono text-cyan-300 truncate">
                  {c.path}
                  {c.line ? `:${c.line}` : ''}
                </span>
                <span className="text-indigo-300 shrink-0">@{c.author}</span>
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">{c.body}</p>
            </div>
          ))}

          {feedback.issueComments.map((c, idx) => (
            <div
              key={`cmt-${idx}`}
              className="p-2 rounded bg-slate-900/80 border border-slate-800 space-y-0.5 text-slate-200"
            >
              <div className="text-[10px] font-medium text-indigo-300">@{c.author}</div>
              <p className="whitespace-pre-wrap leading-relaxed">{c.body}</p>
            </div>
          ))}

          {failedChecks.length === 0 && totalFeedbackItems === 0 && (
            <div className="text-slate-500">No maintainer comments or failing CI checks.</div>
          )}
        </div>
      )}
    </div>
  );
};
