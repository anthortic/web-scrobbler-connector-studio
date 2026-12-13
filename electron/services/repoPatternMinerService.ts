import fs from 'node:fs/promises';
import path from 'node:path';

export interface MinedConnectorProfile {
  file: string;
  label: string;
  isMultiSite: boolean;
  playerSelector?: string;
  artistSelector?: string;
  trackSelector?: string;
  artistTrackSelector?: string;
  albumSelector?: string;
  trackArtSelector?: string;
  pauseButtonSelector?: string;
  playButtonSelector?: string;
  currentTimeSelector?: string;
  durationSelector?: string;
}

export interface LearnedSelectorTokens {
  player: string[];
  artist: string[];
  track: string[];
  artistTrack: string[];
  pause: string[];
  play: string[];
  art: string[];
}

export interface RepoPatternIndex {
  repoDir: string;
  indexedAt: string;
  totalConnectorFiles: number;
  declarativeProfileCount: number;
  profiles: MinedConnectorProfile[];
  learnedTokens: LearnedSelectorTokens;
}

let cachedIndex: RepoPatternIndex | null = null;

export function invalidateRepoPatternCache(): void {
  cachedIndex = null;
}

function extractSelectorProp(source: string, prop: string): string | undefined {
  // Match single-string assignment: Connector.artistSelector = '.foo';
  const strRegex = new RegExp(
    'Connector\\.' + prop + '\\s*=\\s*([\'\\x22\\x60])([^\'\\x22\\x60\\r\\n]+)\\1'
  );
  const strMatch = source.match(strRegex);
  if (strMatch?.[2]) {
    const val = strMatch[2].trim();
    if (val && !val.includes('${')) return val;
  }

  // Match array assignment: Connector.artistSelector = ['.foo', '.bar'];
  const arrRegex = new RegExp('Connector\\.' + prop + '\\s*=\\s*\\[([\\s\\S]*?)\\];');
  const arrMatch = source.match(arrRegex);
  if (arrMatch?.[1]) {
    const items: string[] = [];
    const itemRe = new RegExp('([\'\\x22\\x60])([^\'\\x22\\x60\\r\\n]+)\\1', 'g');
    let m: RegExpExecArray | null;
    while ((m = itemRe.exec(arrMatch[1])) !== null) {
      const s = m[2].trim();
      if (s && !s.includes('${')) items.push(s);
    }
    if (items.length > 0) return items.join(', ');
  }

  return undefined;
}

function extractCssTokens(selector: string): string[] {
  const tokens: string[] = [];
  const matches = selector.match(/[.#][A-Za-z_-][A-Za-z0-9_-]{2,}/g) || [];
  for (const raw of matches) {
    const tok = raw.slice(1).toLowerCase();
    if (
      /^(container|wrapper|content|inner|outer|main|left|right|top|bottom|item|list|row|col|box|text|link|btn|button|icon|img|image|active|hidden|show|open|close|info|meta|name|title)$/.test(
        tok
      )
    ) {
      continue;
    }
    tokens.push(tok);
  }
  return tokens;
}

function topTokens(freq: Map<string, number>, limit: number): string[] {
  return Array.from(freq.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([tok]) => tok);
}

async function loadRegistryMetadata(
  repoDir: string
): Promise<Map<string, { label: string; isMultiSite: boolean }>> {
  const map = new Map<string, { label: string; isMultiSite: boolean }>();
  try {
    const raw = await fs.readFile(path.join(repoDir, 'src/core/connectors.ts'), 'utf8');
    const entryRegex = /\{[^{}]*?label:\s*['"]([^'"]+)['"][^{}]*?js:\s*['"]([^'"]+)['"][^{}]*?\}/gs;
    let m: RegExpExecArray | null;
    while ((m = entryRegex.exec(raw)) !== null) {
      const block = m[0];
      const label = m[1];
      const jsName = m[2].replace(/\.js$/, '.ts');
      const matchesCount = (block.match(/\*?:\/\//g) || []).length;
      map.set(jsName, { label, isMultiSite: matchesCount > 2 });
    }
  } catch {
    // Registry optional
  }
  return map;
}

export async function getRepoPatternIndex(repoDir: string): Promise<RepoPatternIndex | null> {
  if (cachedIndex && cachedIndex.repoDir === repoDir) {
    return cachedIndex;
  }

  const connectorsDir = path.join(repoDir, 'src/connectors');
  let files: string[];
  try {
    files = (await fs.readdir(connectorsDir)).filter((f) => f.endsWith('.ts'));
  } catch {
    return null;
  }

  const registryMeta = await loadRegistryMetadata(repoDir);

  const freqPlayer = new Map<string, number>();
  const freqArtist = new Map<string, number>();
  const freqTrack = new Map<string, number>();
  const freqArtistTrack = new Map<string, number>();
  const freqPause = new Map<string, number>();
  const freqPlay = new Map<string, number>();
  const freqArt = new Map<string, number>();

  const bump = (map: Map<string, number>, sel?: string) => {
    if (!sel) return;
    for (const t of extractCssTokens(sel)) {
      map.set(t, (map.get(t) || 0) + 1);
    }
  };

  const profiles: MinedConnectorProfile[] = [];

  await Promise.all(
    files.map(async (file) => {
      try {
        const src = await fs.readFile(path.join(connectorsDir, file), 'utf8');
        const playerSelector = extractSelectorProp(src, 'playerSelector');
        const artistSelector = extractSelectorProp(src, 'artistSelector');
        const trackSelector = extractSelectorProp(src, 'trackSelector');
        const artistTrackSelector = extractSelectorProp(src, 'artistTrackSelector');
        const albumSelector = extractSelectorProp(src, 'albumSelector');
        const trackArtSelector = extractSelectorProp(src, 'trackArtSelector');
        const pauseButtonSelector = extractSelectorProp(src, 'pauseButtonSelector');
        const playButtonSelector = extractSelectorProp(src, 'playButtonSelector');
        const currentTimeSelector = extractSelectorProp(src, 'currentTimeSelector');
        const durationSelector = extractSelectorProp(src, 'durationSelector');

        bump(freqPlayer, playerSelector);
        bump(freqArtist, artistSelector);
        bump(freqTrack, trackSelector);
        bump(freqArtistTrack, artistTrackSelector);
        bump(freqPause, pauseButtonSelector);
        bump(freqPlay, playButtonSelector);
        bump(freqArt, trackArtSelector);

        const hasDeclarativeMeta =
          Boolean(artistTrackSelector) || Boolean(artistSelector && trackSelector);
        if (!hasDeclarativeMeta) return;

        const meta = registryMeta.get(file);
        profiles.push({
          file,
          label: meta?.label || file.replace(/\.ts$/, ''),
          isMultiSite: meta?.isMultiSite || false,
          playerSelector,
          artistSelector,
          trackSelector,
          artistTrackSelector,
          albumSelector,
          trackArtSelector,
          pauseButtonSelector,
          playButtonSelector,
          currentTimeSelector,
          durationSelector,
        });
      } catch {
        // Ignore unreadable file
      }
    })
  );

  cachedIndex = {
    repoDir,
    indexedAt: new Date().toISOString(),
    totalConnectorFiles: files.length,
    declarativeProfileCount: profiles.length,
    profiles,
    learnedTokens: {
      player: topTokens(freqPlayer, 60),
      artist: topTokens(freqArtist, 60),
      track: topTokens(freqTrack, 60),
      artistTrack: topTokens(freqArtistTrack, 40),
      pause: topTokens(freqPause, 40),
      play: topTokens(freqPlay, 40),
      art: topTokens(freqArt, 40),
    },
  };

  return cachedIndex;
}
