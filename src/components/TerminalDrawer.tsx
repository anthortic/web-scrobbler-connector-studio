import React, { useEffect, useRef, useState } from 'react';
import { Terminal, ChevronDown, ChevronUp, Trash2, Copy, Check } from 'lucide-react';
import type { BuildLogEvent } from '../../shared/types';

interface TerminalDrawerProps {
  open: boolean;
  logs: BuildLogEvent[];
  onToggle: () => void;
  onClear: () => void;
}

export const TerminalDrawer: React.FC<TerminalDrawerProps> = ({
  open,
  logs,
  onToggle,
  onClear,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs, open]);

  const handleCopyLogs = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const fullText = logs.map((entry) => entry.text).join('');
    try {
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback if clipboard API is blocked
      const ta = document.createElement('textarea');
      ta.value = fullText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      className={`shrink-0 border-t border-slate-800 bg-slate-950 transition-all flex flex-col ${
        open ? 'h-60' : 'h-9'
      }`}
    >
      <div
        onClick={onToggle}
        className="h-9 shrink-0 px-3 bg-slate-900/90 flex items-center justify-between cursor-pointer select-none hover:bg-slate-900"
      >
        <div className="flex items-center gap-2 text-xs text-slate-300 font-medium">
          <Terminal className="w-3.5 h-3.5 text-indigo-400" />
          <span>Logs &amp; Output</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
            {logs.length} entries
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {logs.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleCopyLogs}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                title="Copy all logs to clipboard"
              >
                {copied ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy Logs
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClear();
                }}
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200"
                title="Clear logs"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          {open ? (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          )}
        </div>
      </div>

      {open && (
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap select-text"
        >
          {logs.length === 0 ? (
            <span className="text-slate-600">
              No logs yet. Build output, Git commands, and errors will appear here.
            </span>
          ) : (
            logs.map((entry, idx) => (
              <span
                key={idx}
                className={
                  entry.stream === 'stderr'
                    ? 'text-rose-400'
                    : entry.text.includes('[OK]')
                      ? 'text-emerald-400'
                      : entry.stream === 'system'
                        ? 'text-cyan-400'
                        : 'text-slate-300'
                }
              >
                {entry.text}
              </span>
            ))
          )}
        </div>
      )}
    </div>
  );
};
