import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Sparkles,
  ExternalLink,
  Loader2,
  Music,
} from 'lucide-react';
import type { ConnectorIssue, ExistingConnectorInfo } from '../../shared/types';
import type { ElectronWebviewElement } from '../vite-env';

interface WebviewPaneProps {
  selectedIssue: ConnectorIssue | null;
  targetUrl: string;
  onUrlChange: (url: string) => void;
  analyzing: boolean;
  analyzeStatus?: string | null;
  isRetrying?: boolean;
  existingConnector?: ExistingConnectorInfo | null;
  onAnalyze: (webContentsId: number) => void;
  onWebviewIdChange?: (webContentsId: number | null) => void;
}

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export const WebviewPane: React.FC<WebviewPaneProps> = ({
  selectedIssue,
  targetUrl,
  onUrlChange,
  analyzing,
  analyzeStatus,
  isRetrying,
  existingConnector,
  onAnalyze,
  onWebviewIdChange,
}) => {
  const webviewRef = useRef<ElectronWebviewElement | null>(null);
  const [webviewKey, setWebviewKey] = useState(0);
  const [mountedUrl, setMountedUrl] = useState('');
  const [addressInput, setAddressInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!analyzing && !isRetrying) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    setElapsedSec(0);
    const timer = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [analyzing, isRetrying]);

  // Remount a fresh <webview> whenever the user selects a different connector request
  useEffect(() => {
    const nextUrl = selectedIssue?.extractedUrl || '';
    setMountedUrl(nextUrl);
    setAddressInput(nextUrl);
    setIsReady(false);
    setIsLoading(Boolean(nextUrl));
    setCanGoBack(false);
    setCanGoForward(false);
    setWebviewKey((k) => k + 1);
    onWebviewIdChange?.(null);
  }, [selectedIssue?.number]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !mountedUrl) return;

    const syncHistory = () => {
      try {
        setCanGoBack(wv.canGoBack());
        setCanGoForward(wv.canGoForward());
      } catch {
        // webview not attached yet
      }
    };

    const onDomReady = () => {
      setIsReady(true);
      syncHistory();
      try {
        onWebviewIdChange?.(wv.getWebContentsId());
      } catch {
        // ignore
      }
    };
    const onStartLoading = () => setIsLoading(true);
    const onStopLoading = () => {
      setIsLoading(false);
      syncHistory();
    };
    const onDidNavigate = (e: Event) => {
      const navUrl = (e as Event & { url?: string }).url;
      if (navUrl) {
        setAddressInput(navUrl);
        onUrlChange(navUrl);
      }
      syncHistory();
    };

    wv.addEventListener('dom-ready', onDomReady);
    wv.addEventListener('did-start-loading', onStartLoading);
    wv.addEventListener('did-stop-loading', onStopLoading);
    wv.addEventListener('did-navigate', onDidNavigate);
    wv.addEventListener('did-navigate-in-page', onDidNavigate);

    return () => {
      wv.removeEventListener('dom-ready', onDomReady);
      wv.removeEventListener('did-start-loading', onStartLoading);
      wv.removeEventListener('did-stop-loading', onStopLoading);
      wv.removeEventListener('did-navigate', onDidNavigate);
      wv.removeEventListener('did-navigate-in-page', onDidNavigate);
    };
  }, [webviewKey, mountedUrl, onUrlChange, onWebviewIdChange]);

  const handleNavigateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = normalizeUrlInput(addressInput);
    if (!next) return;
    setAddressInput(next);
    onUrlChange(next);
    if (webviewRef.current && isReady && mountedUrl) {
      void webviewRef.current.loadURL(next);
    } else {
      setMountedUrl(next);
      setIsReady(false);
      setWebviewKey((k) => k + 1);
    }
  };

  const handleAnalyzeClick = () => {
    const wv = webviewRef.current;
    if (!wv || !isReady) return;
    onAnalyze(wv.getWebContentsId());
  };

  return (
    <section className="flex-1 flex flex-col min-w-0 min-h-0 bg-slate-950">
      <div className="px-3 py-2 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between gap-3">
        <div className="min-w-0">
          {selectedIssue ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="font-mono font-semibold text-indigo-400 shrink-0">
                #{selectedIssue.number}
              </span>
              <span className="text-slate-200 font-medium truncate">
                {selectedIssue.title}
              </span>
            </div>
          ) : (
            <span className="text-xs text-slate-400">
              Select a connector request from the left queue to inspect its site.
            </span>
          )}
          <p className="text-[11px] text-slate-500 truncate">
            Dismiss cookie banners and start playing a track below before capturing the DOM.
          </p>
        </div>

        <div className="shrink-0 flex items-center gap-1.5">
          <button
            onClick={handleAnalyzeClick}
            disabled={!selectedIssue || !isReady || analyzing || Boolean(isRetrying)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold bg-gradient-to-r text-white shadow-sm transition ${
              isRetrying
                ? 'from-amber-600 to-violet-600 opacity-95 cursor-wait'
                : analyzing
                  ? 'from-indigo-600 to-violet-600 opacity-90 cursor-wait'
                  : 'from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 disabled:opacity-40 disabled:cursor-not-allowed'
            }`}
          >
            {analyzing || isRetrying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {analyzeStatus || (isRetrying ? 'AI retry...' : 'Generating...')}
                {elapsedSec > 0 && (
                  <span className="font-mono text-[11px] opacity-90">{elapsedSec}s</span>
                )}
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                I&apos;m Playing Music — Analyze &amp; Generate
              </>
            )}
          </button>
          {(analyzing || isRetrying) && (
            <button
              type="button"
              onClick={() => void window.studioApi.cancelAiRequest()}
              title="Cancel in-flight AI request"
              className="px-2.5 py-2 rounded-md text-xs font-medium bg-rose-900/80 hover:bg-rose-800 border border-rose-700 text-rose-100 transition"
            >
              Cancel
            </button>
          )}
        </div>
      </div>

      {existingConnector && (
        <div className="px-3 py-1.5 border-b border-sky-800/80 bg-sky-950/60 text-[11px] text-sky-200 flex items-center justify-between gap-2">
          <span className="truncate">
            <strong className="text-sky-300">Update Mode:</strong> Existing connector{' '}
            <code className="text-sky-100">{existingConnector.connectorRelPath}</code> detected —
            existing players and guards will be preserved additively.
          </span>
        </div>
      )}

      <form
        onSubmit={handleNavigateSubmit}
        className="px-2.5 py-1.5 border-b border-slate-800 bg-slate-900/50 flex items-center gap-1.5"
      >
        <button
          type="button"
          disabled={!canGoBack}
          onClick={() => webviewRef.current?.canGoBack() && webviewRef.current.goBack()}
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium hover:bg-slate-800 text-slate-200 disabled:text-slate-600 disabled:hover:bg-transparent disabled:cursor-not-allowed"
          title="Back"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back
        </button>
        <button
          type="button"
          disabled={!canGoForward}
          onClick={() => webviewRef.current?.canGoForward() && webviewRef.current.goForward()}
          className="p-1.5 rounded hover:bg-slate-800 text-slate-200 disabled:text-slate-600 disabled:hover:bg-transparent disabled:cursor-not-allowed"
          title="Forward"
        >
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={!mountedUrl}
          onClick={() => webviewRef.current?.reload()}
          className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 disabled:opacity-40"
          title="Reload"
        >
          <RotateCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-indigo-400' : ''}`} />
        </button>

        <input
          type="text"
          value={addressInput}
          onChange={(e) => setAddressInput(e.target.value)}
          placeholder="https://example-radio.com"
          className="flex-1 px-2.5 py-1 rounded bg-slate-950 border border-slate-800 text-xs font-mono text-slate-200 focus:outline-none focus:border-indigo-500"
        />

        <button
          type="submit"
          className="px-2.5 py-1 rounded text-xs bg-slate-800 hover:bg-slate-700 text-slate-200"
        >
          Go
        </button>

        {targetUrl && (
          <button
            type="button"
            onClick={() => window.studioApi.openExternal(targetUrl)}
            className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200"
            title="Open in System Browser"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        )}
      </form>

      <div className="flex-1 relative bg-slate-950 min-h-0">
        {mountedUrl ? (
          <webview
            key={webviewKey}
            ref={webviewRef as unknown as React.RefObject<HTMLElement>}
            src={mountedUrl}
            partition="persist:scrobbler-preview"
            allowpopups={'true' as unknown as boolean}
            className="w-full h-full bg-white"
          />
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-slate-500 p-8 text-center">
            <Music className="w-10 h-10 mb-3 text-slate-700" />
            <p className="text-sm font-medium text-slate-400">No site loaded</p>
            <p className="text-xs text-slate-600 mt-1 max-w-sm">
              {selectedIssue
                ? 'This issue did not contain a direct URL. Enter the music site URL in the address bar above and click Go.'
                : 'Select a connector request on the left or enter a radio/music website URL in the address bar above.'}
            </p>
          </div>
        )}
      </div>
    </section>
  );
};
