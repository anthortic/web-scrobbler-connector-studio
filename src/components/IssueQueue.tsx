import React, { useMemo, useState } from 'react';
import {
  ExternalLink,
  Globe,
  Search,
  Clock,
  CheckCircle2,
  GitPullRequest,
  FileCode,
} from 'lucide-react';
import type { ConnectorIssue, IssueWorkState } from '../../shared/types';

interface IssueQueueProps {
  issues: ConnectorIssue[];
  selectedIssue: ConnectorIssue | null;
  workStates: Record<number, IssueWorkState>;
  onSelectIssue: (issue: ConnectorIssue) => void;
}

function formatAge(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (days >= 365) return `${(days / 365).toFixed(1)}y ago`;
  if (days >= 30) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.max(days, 0)}d ago`;
}

export const IssueQueue: React.FC<IssueQueueProps> = ({
  issues,
  selectedIssue,
  workStates,
  onSelectIssue,
}) => {
  const [query, setQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = !q
      ? issues
      : issues.filter(
          (i) =>
            String(i.number).includes(q) ||
            i.title.toLowerCase().includes(q) ||
            (i.extractedUrl || '').toLowerCase().includes(q)
        );
    return [...base].sort((a, b) => {
      const diff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      return sortOrder === 'newest' ? diff : -diff;
    });
  }, [issues, query, sortOrder]);

  return (
    <aside className="w-80 shrink-0 border-r border-slate-800 bg-slate-900/60 flex flex-col min-h-0">
      <div className="p-3 border-b border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Requests ({filtered.length})
          </span>
          <button
            type="button"
            onClick={() => setSortOrder((s) => (s === 'newest' ? 'oldest' : 'newest'))}
            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300 border border-slate-700"
            title="Toggle sort order"
          >
            {sortOrder === 'newest' ? 'Newest ↓' : 'Oldest ↑'}
          </button>
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by #issue, title, or URL..."
            className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-md bg-slate-950 border border-slate-800 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80">
        {filtered.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            {issues.length === 0
              ? 'Click "Fetch Connector Requests" to load open issues from web-scrobbler/web-scrobbler.'
              : 'No matching issues.'}
          </div>
        ) : (
          filtered.map((issue) => {
            const active = selectedIssue?.number === issue.number;
            const work = workStates[issue.number];

            return (
              <button
                key={issue.id}
                onClick={() => onSelectIssue(issue)}
                className={`w-full text-left p-3 transition hover:bg-slate-800/60 ${
                  active ? 'bg-indigo-950/50 border-l-2 border-l-indigo-500' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-xs font-mono font-semibold text-indigo-400">
                    #{issue.number}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {work?.status === 'drafted' && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px]">
                        <FileCode className="w-2.5 h-2.5" /> Drafted
                      </span>
                    )}
                    {work?.status === 'committed' && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">
                        <CheckCircle2 className="w-2.5 h-2.5" /> Committed
                      </span>
                    )}
                    {work?.status === 'pr_opened' && (
                      <span
                        onClick={(e) => {
                          if (!work.prUrl) return;
                          e.stopPropagation();
                          window.studioApi.openExternal(work.prUrl);
                        }}
                        title={work.prUrl ? `Open PR #${work.prNumber} on GitHub` : undefined}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-purple-500/15 hover:bg-purple-500/30 text-purple-300 text-[10px]"
                      >
                        <GitPullRequest className="w-2.5 h-2.5" /> PR #{work.prNumber}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-500">
                      <Clock className="w-2.5 h-2.5" />
                      {formatAge(issue.createdAt)}
                    </span>
                  </div>
                </div>

                <p className="text-xs font-medium text-slate-200 line-clamp-2 mb-1.5">
                  {issue.title}
                </p>

                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1 truncate">
                    <Globe className="w-3 h-3 shrink-0 text-slate-500" />
                    <span className="truncate">
                      {issue.extractedUrl || 'No URL found — enter manually'}
                    </span>
                  </span>
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      window.studioApi.openExternal(issue.htmlUrl);
                    }}
                    title="Open issue on GitHub"
                    className="p-0.5 rounded hover:bg-slate-700 text-slate-500 hover:text-slate-200 shrink-0"
                  >
                    <ExternalLink className="w-3 h-3" />
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-600">
                  <span>Created {new Date(issue.createdAt).toLocaleDateString()}</span>
                  {work?.branchName && (
                    <span className="font-mono text-slate-500 truncate" title={work.branchName}>
                      {work.branchName}
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
