import fs from 'node:fs/promises';
import path from 'node:path';
import type { DestructiveDiffWarning, ExistingConnectorInfo } from '../../shared/types';

export interface ExistingConnectorMatch extends ExistingConnectorInfo {
  js: string;
  existingCode: string;
  existingRegistryEntry: string;
}

interface ParsedRegistryEntry {
  rawBlock: string;
  startIndex: number;
  endIndex: number;
  label: string;
  id: string;
  js: string;
  matches: string[];
}

function getRootDomain(hostname: string): string {
  const parts = hostname.toLowerCase().replace(/^www\./, '').split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const lastTwo = parts.slice(-2).join('.');
  if (/^(co\.uk|org\.uk|com\.au|co\.jp|com\.br|co\.nz)$/.test(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

function extractPatternHost(pattern: string): string | null {
  const idx = pattern.indexOf('://');
  if (idx === -1) return null;
  const rest = pattern.slice(idx + 3);
  const slashIdx = rest.indexOf('/');
  const host = (slashIdx === -1 ? rest : rest.slice(0, slashIdx)).toLowerCase();
  return host || null;
}

function patternMatchesHost(pattern: string, urlHost: string): boolean {
  const patHost = extractPatternHost(pattern);
  if (!patHost) return false;
  if (patHost === '*') return true;
  if (patHost.startsWith('*.')) {
    const base = patHost.slice(2);
    return urlHost === base || urlHost.endsWith('.' + base);
  }
  return urlHost === patHost;
}

function parseRegistryEntries(registryRaw: string): ParsedRegistryEntry[] {
  const entries: ParsedRegistryEntry[] = [];
  const arrStart = registryRaw.indexOf('[');
  if (arrStart === -1) return entries;

  let depth = 0;
  let objStart = -1;
  let inStr: string | null = null;
  let escaped = false;

  for (let i = arrStart; i < registryRaw.length; i++) {
    const ch = registryRaw[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      inStr = ch;
      continue;
    }

    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && objStart !== -1) {
        const rawBlock = registryRaw.slice(objStart, i + 1);
        const labelMatch = rawBlock.match(/label:\s*['"]([^'"]+)['"]/);
        const idMatch = rawBlock.match(/id:\s*['"]([^'"]+)['"]/);
        const jsMatch = rawBlock.match(/js:\s*['"]([^'"]+)['"]/);
        const matchesBlock = rawBlock.match(/matches:\s*\[([\s\S]*?)\]/);

        if (labelMatch?.[1] && jsMatch?.[1]) {
          const matches: string[] = [];
          if (matchesBlock?.[1]) {
            const itemRe = /['"]([^'"]+)['"]/g;
            let m: RegExpExecArray | null;
            while ((m = itemRe.exec(matchesBlock[1])) !== null) {
              matches.push(m[1]);
            }
          }
          entries.push({
            rawBlock,
            startIndex: objStart,
            endIndex: i + 1,
            label: labelMatch[1],
            id: idMatch?.[1] || jsMatch[1].replace(/\.(ts|js)$/, ''),
            js: jsMatch[1],
            matches,
          });
        }
        objStart = -1;
      }
    }
  }

  return entries;
}

export async function findExistingConnectorForUrl(
  repoDir: string,
  urlStr: string
): Promise<ExistingConnectorMatch | null> {
  if (!urlStr?.trim()) return null;

  let urlHost: string;
  try {
    urlHost = new URL(urlStr).hostname.toLowerCase();
  } catch {
    return null;
  }
  const urlRoot = getRootDomain(urlHost);

  const registryPath = path.join(repoDir, 'src/core/connectors.ts');
  let registryRaw: string;
  try {
    registryRaw = await fs.readFile(registryPath, 'utf8');
  } catch {
    return null;
  }

  const entries = parseRegistryEntries(registryRaw);
  let matchedEntry: ParsedRegistryEntry | null = null;
  let exactMatch = false;

  for (const entry of entries) {
    if (entry.matches.some((p) => patternMatchesHost(p, urlHost))) {
      matchedEntry = entry;
      exactMatch = true;
      break;
    }
  }

  if (!matchedEntry) {
    for (const entry of entries) {
      const sharesRoot = entry.matches.some((p) => {
        const ph = extractPatternHost(p);
        if (!ph || ph === '*') return false;
        const cleanPh = ph.replace(/^\*\./, '');
        return getRootDomain(cleanPh) === urlRoot;
      });
      if (sharesRoot) {
        matchedEntry = entry;
        exactMatch = false;
        break;
      }
    }
  }

  if (!matchedEntry) return null;

  const siteSlug = matchedEntry.js.replace(/\.(ts|js)$/, '');
  const connectorRelPath = `src/connectors/${siteSlug}.ts`;
  const connectorAbsPath = path.join(repoDir, connectorRelPath);

  let existingCode: string;
  try {
    existingCode = await fs.readFile(connectorAbsPath, 'utf8');
  } catch {
    return null;
  }

  return {
    label: matchedEntry.label,
    id: matchedEntry.id,
    js: matchedEntry.js,
    siteSlug,
    connectorRelPath,
    matches: matchedEntry.matches,
    existingCode,
    existingRegistryEntry: matchedEntry.rawBlock,
    urlAlreadyMatched: exactMatch,
  };
}

export async function findExistingConnectorForUrls(
  repoDir: string,
  urls: string[]
): Promise<ExistingConnectorMatch | null> {
  for (const url of urls) {
    if (!url?.trim()) continue;
    const match = await findExistingConnectorForUrl(repoDir, url);
    if (match) return match;
  }
  return null;
}

export async function appendMatchesToExistingConnector(
  repoDir: string,
  connectorId: string,
  newPatterns: string[]
): Promise<boolean> {
  if (!newPatterns.length) return false;
  const registryPath = path.join(repoDir, 'src/core/connectors.ts');
  const raw = await fs.readFile(registryPath, 'utf8');
  const entries = parseRegistryEntries(raw);
  const target = entries.find((e) => e.id === connectorId);
  if (!target) return false;

  const missing = newPatterns.filter((p) => p && !target.matches.includes(p));
  if (!missing.length) return false;

  const matchesRegex = /(matches:\s*\[)([\s\S]*?)(\])/;
  const updatedBlock = target.rawBlock.replace(matchesRegex, (_full, open, inner, close) => {
    const trimmed = String(inner).trimEnd();
    const needsComma = trimmed.length > 0 && !trimmed.endsWith(',');
    const additions = missing.map((m) => `'${m.replace(/'/g, "\\'")}'`).join(', ');
    return `${open}${trimmed}${needsComma ? ',' : ''} ${additions}${close}`;
  });

  if (updatedBlock === target.rawBlock) return false;

  const updatedFile = raw.slice(0, target.startIndex) + updatedBlock + raw.slice(target.endIndex);
  await fs.writeFile(registryPath, updatedFile, 'utf8');
  return true;
}

function extractImportantSymbols(code: string): string[] {
  const symbols = new Set<string>();
  for (const rawLine of code.split('\n')) {
    const line = rawLine.trim();
    const fnMatch = line.match(/^(?:async\s+)?function\s+([A-Za-z0-9_]+)\s*\(/);
    if (fnMatch?.[1]) symbols.add(`function ${fnMatch[1]}()`);

    const constFnMatch = line.match(/^const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\(/);
    if (constFnMatch?.[1]) symbols.add(`const ${constFnMatch[1]}`);

    const connMatch = line.match(/^Connector\.([A-Za-z0-9_]+)\s*=/);
    if (connMatch?.[1]) symbols.add(`Connector.${connMatch[1]}`);

    const guardMatch = line.match(
      /\b(isStateChangeAllowed|onReady|onStateChanged|applyFilter|MetadataFilter)\b/
    );
    if (guardMatch?.[1]) symbols.add(guardMatch[1]);
  }
  return Array.from(symbols);
}

export function analyzeDestructiveDiff(
  originalCode: string,
  updatedCode: string
): DestructiveDiffWarning {
  const normalizeLines = (src: string) =>
    src
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('//') && !l.startsWith('*') && !l.startsWith('/*'));

  const origLines = normalizeLines(originalCode);
  const nextSet = new Set(normalizeLines(updatedCode));

  let deletedLines = 0;
  for (const line of origLines) {
    if (!nextSet.has(line)) deletedLines += 1;
  }

  const origSymbols = extractImportantSymbols(originalCode);
  const nextSymbols = new Set(extractImportantSymbols(updatedCode));
  const removedSymbols = origSymbols.filter((s) => !nextSymbols.has(s));

  const isDestructive = deletedLines > 5 || removedSymbols.length > 0;
  const parts: string[] = [];
  if (deletedLines > 0) parts.push(`${deletedLines} existing line(s) removed/altered`);
  if (removedSymbols.length > 0) parts.push(`removed: ${removedSymbols.slice(0, 5).join(', ')}`);

  return {
    isDestructive,
    deletedLines,
    removedSymbols,
    summary: isDestructive
      ? `Possible destructive edit to existing connector (${parts.join('; ')}). Review the File Diff tab carefully before committing.`
      : 'Additive update — existing connector logic preserved.',
  };
}
