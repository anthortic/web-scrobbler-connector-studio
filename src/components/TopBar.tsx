import React, { useEffect, useState } from 'react';
import {
  GitBranch,
  GitPullRequest,
  RefreshCw,
  Settings,
  DownloadCloud,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  X,
} from 'lucide-react';
import type { RepoStatus } from '../../shared/types';

interface TopBarProps {
  repoStatus: RepoStatus | null;
  syncingRepo: boolean;
  fetchingIssues: boolean;
  issueCount: number;
  committedCount: number;
  onSyncRepo: () => void;
  onFetchIssues: () => void;
  onOpenSettings: () => void;
  onOpenPrModal: () => void;
  toast?: { kind: 'info' | 'error'; text: string } | null;
  onDismissToast?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  repoStatus,
  syncingRepo,
  fetchingIssues,
  issueCount,
  committedCount,
  onSyncRepo,
  onFetchIssues,
  onOpenSettings,
  onOpenPrModal,
  toast,
  onDismissToast,
}) => {
  const [copiedToast, setCopiedToast] = useState(false);

  useEffect(() => {
    setCopiedToast(false);
  }, [toast?.text]);
  return (
    <header className="h-14 shrink-0 border-b border-slate-800 bg-slate-900/95 px-4 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <div className="h-8 w-8 rounded-lg bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center text-indigo-400 font-bold text-sm">
          WS
        </div>
        <div className="min-w-0">
          <h1 className="text-sm font-semibold text-slate-100 truncate">
            Web Scrobbler Connector Studio
          </h1>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            {repoStatus?.exists ? (
              <>
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  <GitBranch className="w-3 h-3" />
                  {repoStatus.currentBranch || repoStatus.defaultBranch}
                </span>
                {repoStatus.isClean ? (
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                    Clean
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-400">
                    <AlertTriangle className="w-3 h-3" />
                    {repoStatus.dirtyFiles.length} modified
                  </span>
                )}
              </>
            ) : (
              <span className="text-amber-400">Local repo not cloned</span>
            )}
          </div>
        </div>
      </div>

      {/* Inline Error / Status Bar between Title and Sync Repo */}
      <div className="flex-1 min-w-0 flex justify-center px-2" data-slot="topbar-inline-toast">
        {toast && (
          <div
            title={toast.text}
            className={`w-full max-w-xl px-2.5 py-1 rounded-md text-xs flex items-center justify-between gap-2 border ${
              toast.kind === 'error'
                ? 'bg-rose-950/90 border-rose-800 text-rose-200'
                : 'bg-indigo-950/90 border-indigo-800 text-indigo-200'
            }`}
          >
            <span className="truncate select-text">{toast.text}</span>
            <div className="flex items-center gap-1 shrink-0">
              {toast.kind === 'error' && (
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(toast.text);
                    setCopiedToast(true);
                    setTimeout(() => setCopiedToast(false), 2000);
                  }}
                  title="Copy error message"
                  className="p-1 rounded hover:bg-rose-900 text-rose-200"
                >
                  {copiedToast ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={onDismissToast}
                title="Dismiss"
                className="p-1 rounded hover:bg-black/25 opacity-75 hover:opacity-100"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={onSyncRepo}
          disabled={syncingRepo}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 disabled:opacity-50 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncingRepo ? 'animate-spin' : ''}`} />
          {repoStatus?.exists ? 'Sync Repo' : 'Clone / Sync Repo'}
        </button>

        <button
          onClick={onFetchIssues}
          disabled={fetchingIssues}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition"
        >
          <DownloadCloud className={`w-3.5 h-3.5 ${fetchingIssues ? 'animate-pulse' : ''}`} />
          Fetch Connector Requests
          {issueCount > 0 && (
            <span className="ml-1 px-1.5 py-0.5 rounded bg-indigo-800/80 text-[10px]">
              {issueCount}
            </span>
          )}
        </button>

        <button
          onClick={onOpenPrModal}
          disabled={committedCount === 0}
          title={
            committedCount === 0
              ? 'Confirm and commit at least one fix first'
              : 'Push confirmed branch and open Pull Request'
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40 disabled:cursor-not-allowed transition"
        >
          <GitPullRequest className="w-3.5 h-3.5" />
          Create Pull Request
          {committedCount > 0 && (
            <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-800 text-[10px]">
              {committedCount}
            </span>
          )}
        </button>

        <button
          onClick={onOpenSettings}
          className="p-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition"
          title="Settings"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
