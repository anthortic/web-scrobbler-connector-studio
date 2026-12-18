import { webContents } from 'electron';
import ts from 'typescript';
import type { LiveSelectorTestResult } from '../../shared/types';

function evaluateTranspiledConnectorInPage(transpiledJs: string): LiveSelectorTestResult {
  const warnings: string[] = [];

  const toList = (sel: unknown): string[] => {
    if (!sel) return [];
    if (Array.isArray(sel)) {
      return sel.filter((s): s is string => typeof s === 'string' && Boolean(s.trim()));
    }
    if (typeof sel === 'string' && sel.trim()) return [sel];
    return [];
  };

  const queryFirst = (sel: unknown): Element | null => {
    for (const s of toList(sel)) {
      try {
        const el = document.querySelector(s);
        if (el) return el;
      } catch {
        warnings.push('Invalid CSS selector: ' + s);
      }
    }
    return null;
  };

  const queryAll = (sel: unknown): Element[] => {
    const out: Element[] = [];
    for (const s of toList(sel)) {
      try {
        out.push(...Array.from(document.querySelectorAll(s)));
      } catch {
        warnings.push('Invalid CSS selector: ' + s);
      }
    }
    return out;
  };

  const isVis = (el: Element | null): boolean => {
    if (!el) return false;
    try {
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 || r.height > 0;
    } catch {
      return true;
    }
  };

  const cleanText = (val: unknown): string | null => {
    if (typeof val !== 'string') return null;
    const t = val.replace(/\s+/g, ' ').trim();
    return t || null;
  };

  const splitArtistTrack = (
    str: string | null | undefined,
    separators: string[] = [' - ', ' – ', ' — ', ' -', '- '],
    swap = false
  ): { artist: string | null; track: string | null } => {
    const text = cleanText(str);
    if (!text) return { artist: null, track: null };
    for (const sep of separators) {
      const idx = text.indexOf(sep);
      if (idx > 0) {
        const left = cleanText(text.slice(0, idx));
        const right = cleanText(text.slice(idx + sep.length));
        return swap ? { artist: right, track: left } : { artist: left, track: right };
      }
    }
    return { artist: null, track: text };
  };

  const extractBgUrl = (cssVal: string | null | undefined): string | null => {
    if (!cssVal) return null;
    const m = cssVal.match(/url\(["']?([^"')]+)["']?\)/);
    return m?.[1] || null;
  };

  const Util: Record<string, unknown> = {
    defaultSeparators: [' - ', ' – ', ' — '],
    queryElements: (sel: unknown) => {
      const els = queryAll(sel);
      return els.length ? els : null;
    },
    hasElement: (sel: unknown) => Boolean(queryFirst(sel)),
    isElementVisible: (sel: unknown) => isVis(queryFirst(sel)),
    getTextFromSelectors: (sel: unknown, defaultVal: string | null = null) => {
      const el = queryFirst(sel);
      return cleanText(el?.textContent) ?? defaultVal;
    },
    getAttrFromSelectors: (sel: unknown, attr: string) => {
      const el = queryFirst(sel);
      return el?.getAttribute(attr) ?? null;
    },
    getDataFromSelectors: (sel: unknown, prop: string) => {
      const el = queryFirst(sel) as HTMLElement | null;
      return el?.dataset?.[prop] ?? null;
    },
    getCSSPropertyFromSelectors: (sel: unknown, prop: string) => {
      const el = queryFirst(sel);
      if (!el) return null;
      try {
        return window.getComputedStyle(el).getPropertyValue(prop) || null;
      } catch {
        return null;
      }
    },
    extractImageUrlFromCSSProperty: extractBgUrl,
    splitArtistTrack,
    splitArtistAlbum: splitArtistTrack,
    stringToSeconds: (str: string | null | undefined) => {
      const t = cleanText(str);
      if (!t) return 0;
      const parts = t.split(':').map(Number);
      if (parts.some((n) => Number.isNaN(n))) return 0;
      return parts.reduce((acc, n) => acc * 60 + n, 0);
    },
    joinArtists: (els: Element[] | null) =>
      els ? cleanText(els.map((e) => e.textContent?.trim()).filter(Boolean).join(', ')) : null,
  };

  type FilterFn = (text: string) => string;
  const applyFilterRule = (rule: unknown, text: string): string => {
    if (typeof rule === 'function') {
      try {
        const res = (rule as FilterFn)(text);
        return typeof res === 'string' ? res : text;
      } catch {
        return text;
      }
    }
    if (Array.isArray(rule)) {
      return rule.reduce((acc, fn) => applyFilterRule(fn, acc), text);
    }
    return text;
  };

  const builtinFilters: Record<string, unknown> = {
    trim: (s: string) => s.trim(),
    replaceSmartQuotes: (s: string) =>
      s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"'),
    removeZeroWidth: (s: string) => s.replace(/[\u200B-\u200D\uFEFF]/g, ''),
    decodeHtmlEntities: (s: string) => {
      const ta = document.createElement('textarea');
      ta.innerHTML = s;
      return ta.value;
    },
    createFilter: (filterSet: Record<string, unknown>) => ({
      filterField: (field: string, text: string) => {
        if (!filterSet || !(field in filterSet)) return text;
        return applyFilterRule(filterSet[field], text);
      },
      extend: (other: { filterField?: (f: string, t: string) => string }) => ({
        filterField: (field: string, text: string) => {
          const step1 =
            filterSet && field in filterSet ? applyFilterRule(filterSet[field], text) : text;
          return other?.filterField ? other.filterField(field, step1) : step1;
        },
      }),
    }),
    createFilterSetForFields: (fields: string[], fn: unknown) => {
      const set: Record<string, unknown> = {};
      for (const f of fields) set[f] = fn;
      return set;
    },
  };

  const MetadataFilter = new Proxy(builtinFilters, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop.startsWith('create')) {
        return () => ({ filterField: (_f: string, t: string) => t, extend: (o: unknown) => o });
      }
      return (s: string) => s;
    },
  });

  const appliedFilters: Array<{ filterField?: (field: string, text: string) => string }> = [];

  const Connector: Record<string, unknown> = {
    onReady: () => {},
    onStateChanged: () => {},
    applyFilter: (filter: { filterField?: (field: string, text: string) => string }) => {
      if (filter) appliedFilters.push(filter);
    },
    useMediaSessionApi: () => {
      Connector.getArtist = () => navigator.mediaSession?.metadata?.artist || null;
      Connector.getTrack = () => navigator.mediaSession?.metadata?.title || null;
      Connector.getAlbum = () => navigator.mediaSession?.metadata?.album || null;
      Connector.getTrackArt = () => navigator.mediaSession?.metadata?.artwork?.[0]?.src || null;
      if (!Connector.isPlaying && !Connector.pauseButtonSelector && !Connector.playButtonSelector) {
        Connector.isPlaying = () => {
          if (navigator.mediaSession?.playbackState === 'playing') return true;
          if (navigator.mediaSession?.playbackState === 'paused') return false;
          const m = document.querySelector<HTMLMediaElement>('audio, video');
          return m ? !m.paused && !m.ended : false;
        };
      }
    },
  };

  try {
    const runner = new Function('Connector', 'Util', 'MetadataFilter', transpiledJs);
    runner(Connector, Util, MetadataFilter);
  } catch (err: unknown) {
    warnings.push('Connector execution error: ' + (err as Error).message);
  }

  const safeCall = <T,>(label: string, fn: unknown): T | null => {
    if (typeof fn !== 'function') return null;
    try {
      return (fn as () => T)();
    } catch (err: unknown) {
      warnings.push(label + '() error: ' + (err as Error).message);
      return null;
    }
  };

  const runFilters = (field: string, val: string | null): string | null => {
    if (!val) return null;
    let out = val;
    for (const f of appliedFilters) {
      if (typeof f?.filterField === 'function') {
        try {
          out = f.filterField(field, out);
        } catch {
          // ignore filter error
        }
      }
    }
    return cleanText(out);
  };

  let playerFound = true;
  if (Connector.playerSelector) {
    playerFound = Boolean(queryFirst(Connector.playerSelector));
    if (!playerFound) {
      warnings.push('playerSelector not found: ' + String(Connector.playerSelector));
    }
  }

  let artist = cleanText(safeCall<string>('getArtist', Connector.getArtist));
  let track = cleanText(safeCall<string>('getTrack', Connector.getTrack));
  let album = cleanText(safeCall<string>('getAlbum', Connector.getAlbum));

  if (!artist && Connector.artistSelector) {
    const el = queryFirst(Connector.artistSelector);
    if (!el) warnings.push('artistSelector not found: ' + String(Connector.artistSelector));
    artist = cleanText(el?.textContent);
  }

  if (!track && Connector.trackSelector) {
    const el = queryFirst(Connector.trackSelector);
    if (!el) warnings.push('trackSelector not found: ' + String(Connector.trackSelector));
    track = cleanText(el?.textContent);
  }

  if (!album && Connector.albumSelector) {
    album = cleanText(queryFirst(Connector.albumSelector)?.textContent);
  }

  if (!artist || !track) {
    const pair = safeCall<{ artist?: string | null; track?: string | null }>(
      'getArtistTrack',
      Connector.getArtistTrack
    );
    if (pair) {
      artist = artist || cleanText(pair.artist);
      track = track || cleanText(pair.track);
    }
  }

  if ((!artist || !track) && Connector.artistTrackSelector) {
    const el = queryFirst(Connector.artistTrackSelector);
    if (!el) {
      warnings.push('artistTrackSelector not found: ' + String(Connector.artistTrackSelector));
    } else {
      const split = splitArtistTrack(el.textContent);
      artist = artist || split.artist;
      track = track || split.track;
    }
  }

  artist = runFilters('artist', artist);
  track = runFilters('track', track);
  album = runFilters('album', album);

  let trackArt = cleanText(safeCall<string>('getTrackArt', Connector.getTrackArt));
  if (!trackArt && Connector.trackArtSelector) {
    const el = queryFirst(Connector.trackArtSelector);
    if (el instanceof HTMLImageElement) {
      trackArt = el.currentSrc || el.src || null;
    } else if (el) {
      trackArt = extractBgUrl(window.getComputedStyle(el).backgroundImage);
    }
  }

  const currentTime =
    cleanText(String(safeCall<unknown>('getCurrentTime', Connector.getCurrentTime) ?? '')) ||
    cleanText(queryFirst(Connector.currentTimeSelector)?.textContent);

  const duration =
    cleanText(String(safeCall<unknown>('getDuration', Connector.getDuration) ?? '')) ||
    cleanText(queryFirst(Connector.durationSelector)?.textContent);

  let isPlaying: boolean | null = null;
  if (typeof Connector.isPlaying === 'function') {
    const res = safeCall<unknown>('isPlaying', Connector.isPlaying);
    isPlaying = res === null ? null : Boolean(res);
  } else if (Connector.pauseButtonSelector) {
    isPlaying = isVis(queryFirst(Connector.pauseButtonSelector));
  } else if (Connector.playButtonSelector) {
    const el = queryFirst(Connector.playButtonSelector);
    isPlaying = el ? !isVis(el) : null;
  } else {
    const media = document.querySelector<HTMLMediaElement>('audio, video');
    if (media) isPlaying = !media.paused && !media.ended;
  }

  return {
    url: window.location.href,
    playerFound,
    artist,
    track,
    album,
    trackArt,
    isPlaying,
    currentTime,
    duration,
    warnings,
  };
}

export async function runLiveConnectorEvaluation(
  webContentsId: number,
  connectorCode: string
): Promise<LiveSelectorTestResult> {
  const wc = webContents.fromId(webContentsId);
  if (!wc || wc.isDestroyed()) {
    throw new Error('Target webview is not ready.');
  }

  const cleanedSource = connectorCode.replace(/^\s*export\s*\{\s*\}\s*;?/gm, '');
  const { outputText } = ts.transpileModule(cleanedSource, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.None,
    },
  });

  const script =
    '(' + evaluateTranspiledConnectorInPage.toString() + ')(' + JSON.stringify(outputText) + ')';
  return (await wc.executeJavaScript(script, true)) as LiveSelectorTestResult;
}
