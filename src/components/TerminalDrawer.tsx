import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Terminal,
  ChevronDown,
  ChevronUp,
  Trash2,
  Copy,
  Check,
  CheckSquare,
  Square,
} from 'lucide-react';
import type { BuildLogEvent } from '../../shared/types';

interface TerminalDrawerProps {
  open: boolean;
  logs: BuildLogEvent[];
  onToggle: () => void;
  onClear: () => void;
}

interface LogLineItem {
  id: number;
  stream: BuildLogEvent['stream'];
  text: string;
}

async function copyTextToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
}

export const TerminalDrawer: React.FC<TerminalDrawerProps> = ({
  open,
  logs,
  onToggle,
  onClear,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastClickedIdxRef = useRef<number | null>(null);

  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedSelected, setCopiedSelected] = useState(false);
  const [copiedLineId, setCopiedLineId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  // Flatten chunks into clean individual log lines/messages
  const lines = useMemo<LogLineItem[]>(() => {
    const out: LogLineItem[] = [];
    let idCounter = 0;
    for (const entry of logs) {
      const normalized = entry.text.replace(/\r\n/g, '\n');
      const parts = normalized.split('\n');
      for (let i = 0; i < parts.length; i++) {
        const line = parts[i];
        // Skip trailing empty element created by a terminating newline
        if (i === parts.length - 1 && line === '') continue;
        out.push({
          id: idCounter++,
          stream: entry.stream,
          text: line,
        });
      }
    }
    return out;
  }, [logs]);

  useEffect(() => {
    if (open && scrollRef.current && selectedIds.size === 0) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [lines.length, open, selectedIds.size]);

  useEffect(() => {
    if (logs.length === 0) {
      setSelectedIds(new Set());
      lastClickedIdxRef.current = null;
    }
  }, [logs.length]);

  const handleCopyAll = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const fullText = lines.map((l) => l.text).join('\n');
    await copyTextToClipboard(fullText);
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 2000);
  };

  const handleCopySelected = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const chosen = lines
      .filter((l) => selectedIds.has(l.id))
      .map((l) => l.text)
      .join('\n');
    if (!chosen) return;
    await copyTextToClipboard(chosen);
    setCopiedSelected(true);
    setTimeout(() => setCopiedSelected(false), 2000);
  };

  const handleCopySingleLine = async (e: React.MouseEvent, item: LogLineItem) => {
    e.stopPropagation();
    await copyTextToClipboard(item.text);
    setCopiedLineId(item.id);
    setTimeout(() => setCopiedLineId((cur) => (cur === item.id ? null : cur)), 1800);
  };

  const handleToggleLineSelect = (e: React.MouseEvent, idx: number, id: number) => {
    e.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (e.shiftKey && lastClickedIdxRef.current !== null) {
        const start = Math.min(lastClickedIdxRef.current, idx);
        const end = Math.max(lastClickedIdxRef.current, idx);
        for (let i = start; i <= end; i++) {
          next.add(lines[i].id);
        }
      } else if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    lastClickedIdxRef.current = idx;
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
            {lines.length} lines
          </span>
          {selectedIds.size > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
              {selectedIds.size} selected (Shift+Click for range)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {selectedIds.size > 0 && (
            <>
              <button
                type="button"
                onClick={handleCopySelected}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-indigo-600 hover:bg-indigo-500 text-white"
                title="Copy selected log lines"
              >
                {copiedSelected ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-200" />
                    Copied ({selectedIds.size})
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy Selected ({selectedIds.size})
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIds(new Set());
                  lastClickedIdxRef.current = null;
                }}
                className="px-2 py-1 rounded text-[11px] text-slate-400 hover:text-slate-200 hover:bg-slate-800"
              >
                Clear Sel
              </button>
            </>
          )}

          {lines.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleCopyAll}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                title="Copy all logs to clipboard"
              >
                {copiedAll ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    Copied All
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy All
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIds(new Set());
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
          className="flex-1 overflow-y-auto py-1.5 px-2 font-mono text-[11px] leading-relaxed"
        >
          {lines.length === 0 ? (
            <div className="px-2 py-1 text-slate-600">
              No logs yet. Git sync, AI progress, live checks, and errors will appear here.
            </div>
          ) : (
            <div className="space-y-0.5">
              {lines.map((item, idx) => {
                const isSelected = selectedIds.has(item.id);
                const textColor =
                  item.stream === 'stderr'
                    ? 'text-rose-400'
                    : item.text.includes('[OK]')
                      ? 'text-emerald-400'
                      : item.text.includes('[AI Thinking]')
                        ? 'text-violet-300'
                        : item.stream === 'system'
                          ? 'text-cyan-400'
                          : 'text-slate-300';

                return (
                  <div
                    key={item.id}
                    className={`group flex items-start gap-2 px-1.5 py-0.5 rounded transition ${
                      isSelected
                        ? 'bg-indigo-950/70 ring-1 ring-indigo-500/40'
                        : 'hover:bg-slate-900/80'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => handleToggleLineSelect(e, idx, item.id)}
                      title="Select line (Shift+Click to select a range)"
                      className={`mt-0.5 shrink-0 transition ${
                        isSelected
                          ? 'text-indigo-400 opacity-100'
                          : 'text-slate-600 opacity-40 group-hover:opacity-100 hover:text-slate-300'
                      }`}
                    >
                      {isSelected ? (
                        <CheckSquare className="w-3 h-3" />
                      ) : (
                        <Square className="w-3 h-3" />
                      )}
                    </button>

                    <span className={`flex-1 min-w-0 whitespace-pre-wrap break-all select-text ${textColor}`}>
                      {item.text || ' '}
                    </span>

                    <button
                      type="button"
                      onClick={(e) => void handleCopySingleLine(e, item)}
                      title="Copy this line"
                      className="shrink-0 p-0.5 rounded opacity-0 group-hover:opacity-100 hover:bg-slate-800 text-slate-400 hover:text-slate-100 transition"
                    >
                      {copiedLineId === item.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
