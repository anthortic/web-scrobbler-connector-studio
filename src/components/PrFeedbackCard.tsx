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
  Wrench,
  Loader2,
} from 'lucide-react';
import type { PrFeedbackSummary } from '../../shared/types';

interface PrFeedbackCardProps {
  feedback: PrFeedbackSummary | null;
  loading: boolean;
  diagnosing: boolean;
  includeInAi: boolean;
  onToggleIncludeInAi: (next: boolean) => void;
  onRefresh: () => void;
  onFixWithAi: () => void;
}

export const PrFeedbackCard: React.FC<PrFeedbackCardProps> = ({
  feedback,
  loading,
  diagnosing,
  includeInAi,
  onToggleIncludeInAi,
  onRefresh,
  onFixWithAi,
}) => {
  const [expanded, setExpanded] = useState(false);

  const failedChecks = (feedback?.checks || []).filter(
    (c) =>
      c.conclusion &&
      c.conclusion !== 'success' &&
      c.conclusion !== 'neutral' &&
      c.conclusion !== 'skipped'
  );
  const passedChecks = (feedback?.checks || []).filter((c) => c.conclusion === 'success');
  const totalFeedbackItems =
    (feedback?.reviews.length || 0) +
    (feedback?.inlineComments.length || 0) +
    (feedback?.issueComments.length || 0);

  // Auto-expand when there is maintainer feedback or failing CI checks
  useEffect(() => {
    if (feedback && (failedChecks.length > 0 || totalFeedbackItems > 0)) {
      setExpanded(true);
    }
  }, [feedback?.prNumber, failedChecks.length, totalFeedbackItems]);

  if (!feedback && !loading) return null;

  return (
    <div className="border-b border-slate-800 bg-purple-950/20 text-[11px] shrink-0">
      <div
        onClick={() => setExpanded((e) => !e)}
        className="px-3 py-2 flex items-center justify-between gap-2 cursor-pointer select-none hover:bg-purple-950/35"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GitPullRequest className="w-3.5 h-3.5 text-purple-400 shrink-0" />
          {loading && !feedback ? (
            <span className="text-purple-200 inline-flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              Fetching GitHub PR feedback &amp; CI checks...
            </span>
          ) : feedback ? (
            <>
              <span className="font-semibold text-purple-200 shrink-0">
                PR #{feedback.prNumber}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                  feedback.merged
                    ? 'bg-purple-500/20 text-purple-300'
                    : feedback.state === 'open'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-rose-500/15 text-rose-300'
                }`}
              >
                {feedback.merged ? 'Merged' : feedback.state}
              </span>
              {failedChecks.length > 0 && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] shrink-0">
                  <XCircle className="w-2.5 h-2.5" />
                  {failedChecks.length} CI failed
                </span>
              )}
              {totalFeedbackItems > 0 && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px] shrink-0">
                  <MessageSquare className="w-2.5 h-2.5" />
                  {totalFeedbackItems} note{totalFeedbackItems === 1 ? '' : 's'}
                </span>
              )}
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-1 shrink-0">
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
                title="Refresh latest PR feedback & CI checks from GitHub"
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100 disabled:opacity-40"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </>
          )}
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          )}
        </div>
      </div>

      {expanded && feedback && (
        <div className="px-3 pb-2.5 space-y-2 max-h-52 overflow-y-auto border-t border-purple-900/40 pt-2">
          {/* Action Row */}
          <div data-slot="pr-action-top" className="pb-2 border-b border-purple-900/40 flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[10px] text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeInAi}
                onChange={(e) => onToggleIncludeInAi(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 text-violet-500"
              />
              Include PR feedback in AI Diagnose &amp; Fix
            </label>

            <button
              type="button"
              disabled={diagnosing}
              onClick={onFixWithAi}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-semibold bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-50"
            >
              {diagnosing ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Diagnosing...
                </>
              ) : (
                <>
                  <Wrench className="w-3 h-3" />
                  Fix PR Feedback w/ AI
                </>
              )}
            </button>
          </div>

          {/* CI Checks */}
          {feedback.checks.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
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
                          ? 'bg-rose-950/60 border-rose-800 text-rose-200 hover:bg-rose-900/70'
                          : ok
                            ? 'bg-emerald-950/40 border-emerald-900 text-emerald-300'
                            : 'bg-slate-900 border-slate-700 text-slate-300'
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

          {/* Reviews */}
          {feedback.reviews.map((r, idx) => (
            <div
              key={`rev-${idx}`}
              className={`p-2 rounded border space-y-0.5 ${
                r.state === 'CHANGES_REQUESTED'
                  ? 'bg-amber-950/40 border-amber-800/70 text-amber-100'
                  : 'bg-slate-950/80 border-slate-800 text-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-semibold text-indigo-300">@{r.author}</span>
                <span className="font-mono uppercase text-[9px] text-amber-300">{r.state}</span>
              </div>
              {r.body && <p className="whitespace-pre-wrap leading-relaxed">{r.body}</p>}
            </div>
          ))}

          {/* Inline Code Review Comments */}
          {feedback.inlineComments.map((c, idx) => (
            <div
              key={`inl-${idx}`}
              className="p-2 rounded bg-slate-950/90 border border-slate-800 space-y-1 text-slate-200"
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

          {/* Conversation Comments */}
          {feedback.issueComments.map((c, idx) => (
            <div
              key={`cmt-${idx}`}
              className="p-2 rounded bg-slate-950/80 border border-slate-800 space-y-0.5 text-slate-200"
            >
              <div className="text-[10px] font-semibold text-indigo-300">@{c.author}</div>
              <p className="whitespace-pre-wrap leading-relaxed">{c.body}</p>
            </div>
          ))}

          {failedChecks.length === 0 && totalFeedbackItems === 0 && (
            <div className="text-slate-400">
              No maintainer comments or failing CI checks found on PR #{feedback.prNumber}.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
