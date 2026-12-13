import fs from 'node:fs/promises';
import path from 'node:path';
import type { GeneratedConnectorPayload } from '../../shared/types';
import { formatConnectorFiles } from './gitService';

function detectIndent(content: string): string {
  const match = content.match(/\n(\t+| {2,4})\{/);
  return match?.[1] ?? '\t';
}

function detectJsExtensionConvention(content: string): '.ts' | '.js' {
  const tsCount = (content.match(/js:\s*['"][^'"]+\.ts['"]/g) || []).length;
  const jsCount = (content.match(/js:\s*['"][^'"]+\.js['"]/g) || []).length;
  return tsCount >= jsCount ? '.ts' : '.js';
}

function formatConnectorsEntry(
  payload: GeneratedConnectorPayload,
  indent: string,
  jsExt: '.ts' | '.js'
): string {
  const inner = `${indent}${indent}`;
  const matchesBlock =
    payload.matches.length === 1
      ? `['${payload.matches[0]}']`
      : `[\n${payload.matches.map((m) => `${inner}${indent}'${m}',`).join('\n')}\n${inner}]`;

  return [
    `${indent}{`,
    `${inner}label: '${payload.label.replace(/'/g, "\\'")}',`,
    `${inner}matches: ${matchesBlock},`,
    `${inner}js: '${payload.siteSlug}${jsExt}',`,
    `${inner}id: '${payload.id.replace(/'/g, "\\'")}',`,
    `${indent}},`,
  ].join('\n');
}

export async function writeConnectorFiles(params: {
  repoDir: string;
  payload: GeneratedConnectorPayload;
}): Promise<{ connectorRelPath: string; connectorAbsPath: string }> {
  const { repoDir, payload } = params;
  const connectorRelPath = `src/connectors/${payload.siteSlug}.ts`;
  const connectorAbsPath = path.join(repoDir, connectorRelPath);

  const normalizedCode = payload.connectorCode.endsWith('\n')
    ? payload.connectorCode
    : `${payload.connectorCode}\n`;
  await fs.writeFile(connectorAbsPath, normalizedCode, 'utf8');

  const registryPath = path.join(repoDir, 'src/core/connectors.ts');
  const registryContent = await fs.readFile(registryPath, 'utf8');

  const alreadyExists =
    registryContent.includes(`id: '${payload.id}'`) ||
    registryContent.includes(`js: '${payload.siteSlug}.ts'`) ||
    registryContent.includes(`js: '${payload.siteSlug}.js'`);

  if (!alreadyExists) {
    const indent = detectIndent(registryContent);
    const jsExt = detectJsExtensionConvention(registryContent);
    const entryBlock = formatConnectorsEntry(payload, indent, jsExt);

    const closingArrayRegex = /\n\](?:\s*as\s+[^;]+)?;\s*$/;
    const match = registryContent.match(closingArrayRegex);
    if (!match || match.index === undefined) {
      throw new Error('Could not locate closing array bracket in src/core/connectors.ts');
    }

    const beforeClose = registryContent.slice(0, match.index);
    const afterClose = registryContent.slice(match.index);
    const trimmedBefore = beforeClose.replace(/\s+$/, '');
    const needsComma = !trimmedBefore.endsWith(',') && !trimmedBefore.endsWith('[');
    const updated = `${trimmedBefore}${needsComma ? ',' : ''}\n${entryBlock}${afterClose}`;

    await fs.writeFile(registryPath, updated, 'utf8');
  }

  await formatConnectorFiles(repoDir, [connectorRelPath, 'src/core/connectors.ts']);

  return { connectorRelPath, connectorAbsPath };
}
