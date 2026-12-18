import { GoogleGenAI, Type } from '@google/genai';
import { generateContentMonitored } from './geminiStreamHelper';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ConnectorIssue,
  DiagnoseAndFixInput,
  DomCaptureResult,
  GeneratedConnectorPayload,
} from '../../shared/types';
import type { ExistingConnectorMatch } from './existingConnectorService';

async function loadRepoFewShotContext(repoDir: string): Promise<{
  connectorsTsSnippet: string;
  sampleConnectors: Array<{ filename: string; content: string }>;
}> {
  const connectorsTsPath = path.join(repoDir, 'src/core/connectors.ts');
  let connectorsTsRaw = '';
  try {
    connectorsTsRaw = await fs.readFile(connectorsTsPath, 'utf8');
  } catch {
    throw new Error(`Could not read ${connectorsTsPath}. Ensure the repo is cloned and synced.`);
  }

  const lines = connectorsTsRaw.split('\n');
  const head = lines.slice(0, 75).join('\n');
  const tail = lines.slice(-65).join('\n');
  const connectorsTsSnippet = `${head}\n// ... existing entries omitted ...\n${tail}`;

  const connectorsDir = path.join(repoDir, 'src/connectors');
  const preferredSamples = ['radionomy.ts', 'somafm.ts', 'radioparadise.ts', 'nts-live.ts', 'kexp.ts'];
  const allFiles = (await fs.readdir(connectorsDir)).filter((f) => f.endsWith('.ts'));

  const chosen: string[] = [];
  for (const pref of preferredSamples) {
    if (allFiles.includes(pref) && chosen.length < 3) {
      chosen.push(pref);
    }
  }

  if (chosen.length < 3) {
    for (const file of allFiles) {
      if (chosen.includes(file)) continue;
      const content = await fs.readFile(path.join(connectorsDir, file), 'utf8');
      if (content.split('\n').length <= 60 && content.includes('Connector.')) {
        chosen.push(file);
        if (chosen.length >= 3) break;
      }
    }
  }

  const sampleConnectors = await Promise.all(
    chosen.map(async (filename) => ({
      filename,
      content: await fs.readFile(path.join(connectorsDir, filename), 'utf8'),
    }))
  );

  return { connectorsTsSnippet, sampleConnectors };
}

export const SYSTEM_INSTRUCTION = [
  'You are a senior maintainer of the open-source "web-scrobbler/web-scrobbler" browser extension.',
  'Inspect the live sanitized DOM snapshot, MediaSession metadata, and <audio>/<video> telemetry captured while music is playing, and generate an idiomatic, minimal, reliable Web Scrobbler TypeScript connector.',
  '',
  'Follow official web-scrobbler connector conventions strictly:',
  '1. Every connector file begins with "export {};" so TypeScript treats it as a module while referencing globals (Connector, Util, MetadataFilter).',
  '2. Prefer declarative selector properties whenever possible: playerSelector, artistSelector, trackSelector (or artistTrackSelector), albumSelector, trackArtSelector, currentTimeSelector, durationSelector, pauseButtonSelector / playButtonSelector, or isPlaying().',
  '3. If navigator.mediaSession.metadata has accurate live artist & track values, you may use Connector.useMediaSessionApi() when appropriate.',
  '4. Do NOT call .trim() or return || null inside custom getters — web-scrobbler core handles trimming and null normalization automatically.',
  '5. Avoid brittle random CSS-in-JS hashes when semantic IDs, data-testid, aria-label, or stable structural classes exist.',
  '6. Match exact formatting and js filename extension convention shown in the repo src/core/connectors.ts.',
].join('\n');

export async function generateConnectorWithGemini(params: {
  apiKey: string;
  model: string;
  repoDir: string;
  issue: ConnectorIssue;
  capture: DomCaptureResult;
}): Promise<GeneratedConnectorPayload> {
  if (!params.apiKey.trim()) {
    throw new Error('Gemini API Key is not configured. Please add it in Settings.');
  }

  const { connectorsTsSnippet, sampleConnectors } = await loadRepoFewShotContext(params.repoDir);

  const samplesBlock = sampleConnectors
    .map((s) => '### Sample: src/connectors/' + s.filename + '\n' + s.content.trim())
    .join('\n\n');

  const userPrompt = [
    '## GitHub Connector Request Issue',
    '- Issue: #' + params.issue.number,
    '- Title: ' + params.issue.title,
    '- Description:\n' + params.issue.body.slice(0, 2000),
    '',
    '## Live Playback Capture',
    '- URL: ' + params.capture.url,
    '- Document Title: ' + params.capture.title,
    '- MediaSession Metadata: ' + JSON.stringify(params.capture.mediaSession, null, 2),
    '- Media Elements: ' + JSON.stringify(params.capture.mediaElements, null, 2),
    '',
    '## Existing Repo Reference: src/core/connectors.ts',
    connectorsTsSnippet,
    '',
    '## Existing Repo Sample Connectors',
    samplesBlock,
    '',
    '## Captured Sanitized DOM Snapshot (captured while music is playing)',
    params.capture.sanitizedHtml,
    '',
    'Analyze the DOM snapshot and playback metadata, determine the exact selectors and playback detection logic, and return the structured JSON response.',
  ].join('\n');

  const ai = new GoogleGenAI({ apiKey: params.apiKey.trim() });
  const response = await generateContentMonitored(ai, {
    model: params.model.trim() || 'gemini-3.8-flash',
    contents: userPrompt,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      temperature: 0.15,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          siteSlug: { type: Type.STRING },
          label: { type: Type.STRING },
          id: { type: Type.STRING },
          matches: { type: Type.ARRAY, items: { type: Type.STRING } },
          connectorCode: { type: Type.STRING },
          connectorsTsEntry: { type: Type.STRING },
          detectedSelectorsSummary: { type: Type.STRING },
          notes: { type: Type.STRING },
        },
        required: [
          'siteSlug',
          'label',
          'id',
          'matches',
          'connectorCode',
          'connectorsTsEntry',
          'detectedSelectorsSummary',
          'notes',
        ],
      },
    },
  });

  const text = response.text;
  if (!text) {
    throw new Error('Gemini returned an empty response.');
  }

  const parsed = JSON.parse(text) as GeneratedConnectorPayload;
  parsed.siteSlug = parsed.siteSlug
    .toLowerCase()
    .replace(/\.ts$/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return parsed;
}

export async function diagnoseAndFixConnectorWithGemini(params: {
  apiKey: string;
  model: string;
  repoDir: string;
  input: DiagnoseAndFixInput;
}): Promise<GeneratedConnectorPayload> {
  if (!params.apiKey.trim()) {
    throw new Error('Gemini API Key is not configured. Please add it in Settings.');
  }

  const { connectorsTsSnippet, sampleConnectors } = await loadRepoFewShotContext(params.repoDir);
  const { input } = params;

  const samplesBlock = sampleConnectors
    .map((s) => '### Sample: src/connectors/' + s.filename + '\n' + s.content.trim())
    .join('\n\n');

  const diagnosisPrompt = [
    '## Task: Diagnose & Fix a Failing Web Scrobbler Connector',
    'The previous connector attempt failed live verification on the playing website. Diagnose WHY it failed using the Analysis Pane details, Live Selector Check telemetry, and fresh DOM snapshot below, then return a corrected connector.',
    '',
    '## GitHub Connector Request Issue',
    '- Issue: #' + input.issue.number,
    '- Title: ' + input.issue.title,
    '- Description:\n' + input.issue.body.slice(0, 1500),
    '',
    '## Previous Connector Code (FAILED)',
    input.previousCode,
    '',
    '## Analysis Pane Details from Previous Attempt',
    '### Detected Selectors Summary',
    input.previousSummary || '(none)',
    '### Previous Notes',
    input.previousNotes || '(none)',
    '### Local Analyzer Telemetry',
    JSON.stringify(input.capture.localAnalysis ?? null, null, 2),
    '',
    '## Live In-Pane Selector Check Results (Observed Failure)',
    JSON.stringify(input.liveTest ?? { note: 'Live check returned no match' }, null, 2),
    '',
    input.userHint?.trim()
      ? '## User Hint (HIGH PRIORITY)\n' + input.userHint.trim() + '\n'
      : '',
    ...(input.prFeedback
      ? [
          '## GitHub Pull Request #' +
            input.prFeedback.prNumber +
            ' Feedback & CI Checks (MUST ADDRESS ALL ITEMS)',
          '- PR State: ' +
            input.prFeedback.state +
            (input.prFeedback.merged ? ' (merged)' : '') +
            (input.prFeedback.mergeableState ? ' | mergeable: ' + input.prFeedback.mergeableState : ''),
          ...(input.prFeedback.checks.filter(
            (c) => c.conclusion && c.conclusion !== 'success' && c.conclusion !== 'neutral' && c.conclusion !== 'skipped' && !/verify (category|version) label/i.test(c.name)
          ).length > 0
            ? [
                '### Failing CI Checks:',
                ...input.prFeedback.checks
                  .filter(
                    (c) =>
                      c.conclusion && c.conclusion !== 'success' && c.conclusion !== 'neutral' && c.conclusion !== 'skipped' && !/verify (category|version) label/i.test(c.name)
                  )
                  .map(
                    (c) =>
                      '- [' +
                      c.conclusion +
                      '] ' +
                      c.name +
                      (c.title ? ': ' + c.title : '') +
                      (c.summary ? '\n  ' + c.summary.slice(0, 500) : '')
                  ),
              ]
            : []),
          ...(input.prFeedback.reviews.length > 0
            ? [
                '### Maintainer Reviews:',
                ...input.prFeedback.reviews.map(
                  (r) => '- @' + r.author + ' [' + r.state + ']: ' + (r.body || '(no comment body)')
                ),
              ]
            : []),
          ...(input.prFeedback.inlineComments.length > 0
            ? [
                '### Inline Code Review Comments:',
                ...input.prFeedback.inlineComments.map(
                  (c) =>
                    '- ' +
                    c.path +
                    (c.line ? ':' + c.line : '') +
                    ' (@' +
                    c.author +
                    '): ' +
                    c.body +
                    (c.diffHunk ? '\n  Diff context:\n  ' + c.diffHunk.replace(/\n/g, '\n  ') : '')
                ),
              ]
            : []),
          ...(input.prFeedback.issueComments.length > 0
            ? [
                '### PR Conversation Comments:',
                ...input.prFeedback.issueComments.map(
                  (c) => '- @' + c.author + ': ' + c.body.slice(0, 800)
                ),
              ]
            : []),
          '',
        ]
      : []),
    '## Fresh Live Playback Capture',
    '- URL: ' + input.capture.url,
    '- Document Title: ' + input.capture.title,
    '- MediaSession Metadata: ' + JSON.stringify(input.capture.mediaSession, null, 2),
    '- Media Elements: ' + JSON.stringify(input.capture.mediaElements, null, 2),
    '',
    '## Existing Repo Reference: src/core/connectors.ts',
    connectorsTsSnippet,
    '',
    '## Existing Repo Sample Connectors',
    samplesBlock,
    '',
    '## Fresh Sanitized DOM Snapshot (captured while music is playing)',
    input.capture.sanitizedHtml,
    '',
    'Instructions:',
    input.mode === 'update'
      ? 'CRITICAL: This is an UPDATE to an existing connector. Preserve ALL existing players, guards (isStateChangeAllowed, onReady, onStateChanged, filters), helper functions, and selectors. Only fix/add support for the newly observed player.'
      : '',
    '1. Verify EVERY CSS selector you output actually exists verbatim in the Fresh Sanitized DOM Snapshot above.',
    '2. If artist and track appear together in one element (e.g. "Artist - Track"), use Connector.artistTrackSelector (or custom Connector.getArtist / Connector.getTrack if custom splitting is needed).',
    '3. If a single button toggles class/attribute instead of hiding/showing separate play/pause buttons, use Connector.isPlaying = () => ... or inspect the <audio> element.',
    '4. Explain clearly in the "diagnosis" field what failed in the previous attempt and exactly what you changed to fix it.',
  ].join('\n');

  const ai = new GoogleGenAI({ apiKey: params.apiKey.trim() });
  const response = await generateContentMonitored(ai, {
    model: params.model.trim() || 'gemini-3.8-flash',
    contents: diagnosisPrompt,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          diagnosis: {
            type: Type.STRING,
            description: 'Concise diagnosis of why the previous selectors failed and what was fixed',
          },
          siteSlug: { type: Type.STRING },
          label: { type: Type.STRING },
          id: { type: Type.STRING },
          matches: { type: Type.ARRAY, items: { type: Type.STRING } },
          connectorCode: { type: Type.STRING },
          connectorsTsEntry: { type: Type.STRING },
          detectedSelectorsSummary: { type: Type.STRING },
          notes: { type: Type.STRING },
        },
        required: [
          'diagnosis',
          'siteSlug',
          'label',
          'id',
          'matches',
          'connectorCode',
          'connectorsTsEntry',
          'detectedSelectorsSummary',
          'notes',
        ],
      },
    },
  });

  const text = response.text;
  if (!text) {
    throw new Error('Gemini returned an empty diagnosis response.');
  }

  const parsed = JSON.parse(text) as GeneratedConnectorPayload;
  parsed.siteSlug = parsed.siteSlug
    .toLowerCase()
    .replace(/\.ts$/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  parsed.source = 'gemini';

  return parsed;
}

export async function updateExistingConnectorWithGemini(params: {
  apiKey: string;
  model: string;
  repoDir: string;
  issue: ConnectorIssue;
  capture: DomCaptureResult;
  existing: ExistingConnectorMatch;
}): Promise<GeneratedConnectorPayload & { additionalMatches?: string[] }> {
  if (!params.apiKey.trim()) {
    throw new Error(
      `Existing connector "${params.existing.connectorRelPath}" detected. A Gemini API Key is required in Settings to safely merge support for this player without overwriting existing players.`
    );
  }

  const { existing, capture, issue } = params;

  const updateSystemInstruction = [
    SYSTEM_INSTRUCTION,
    '',
    'CRITICAL ADDITIVE UPDATE RULES (STRICTLY ENFORCED):',
    '1. You are UPDATING an existing connector that ALREADY supports one or more players on this site.',
    '2. You MUST preserve 100% of existing players, helper functions, conditional branches, default-metadata guards (isStateChangeAllowed), lifecycle hooks (onReady, onStateChanged), filters, and selectors.',
    '3. NEVER delete, simplify, or replace existing player logic with a single-player connector.',
    '4. Integrate support for the newly observed player additively alongside existing players.',
    '5. Only return patterns in additionalMatches if the live URL is not already matched by existing matches[].',
  ].join('\n');

  const userPrompt = [
    '## Task: Additively Update an Existing Web Scrobbler Connector',
    'Preserve ALL existing players, guards, and logic in the existing connector file while adding support for the new player/page captured below.',
    '',
    '## GitHub Issue',
    '- Issue: #' + issue.number,
    '- Title: ' + issue.title,
    '- All Extracted URLs: ' + JSON.stringify(issue.extractedUrls || [issue.extractedUrl].filter(Boolean)),
    '- Description:\n' + issue.body.slice(0, 1800),
    '',
    '## Existing Connector File: ' + existing.connectorRelPath + ' (MUST PRESERVE ALL EXISTING LOGIC)',
    existing.existingCode,
    '',
    '## Existing src/core/connectors.ts Entry',
    existing.existingRegistryEntry,
    '- URL already matched by existing matches[]: ' + String(existing.urlAlreadyMatched),
    '',
    '## Live Playback Capture of the New / Unhandled Player',
    '- URL: ' + capture.url,
    '- Document Title: ' + capture.title,
    '- MediaSession Metadata: ' + JSON.stringify(capture.mediaSession, null, 2),
    '- Media Elements: ' + JSON.stringify(capture.mediaElements, null, 2),
    '- Local Analyzer Hints (READ-ONLY hints from this single page): ' +
      JSON.stringify(capture.localAnalysis ?? null, null, 2),
    '',
    '## Captured Sanitized DOM Snapshot (while music is playing)',
    capture.sanitizedHtml,
    '',
    'Return the complete updated TypeScript file with ALL existing players and guards preserved plus additive support for this new player.',
  ].join('\n');

  const ai = new GoogleGenAI({ apiKey: params.apiKey.trim() });
  const response = await generateContentMonitored(ai, {
    model: params.model.trim() || 'gemini-3.8-flash',
    contents: userPrompt,
    config: {
      systemInstruction: updateSystemInstruction,
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          connectorCode: { type: Type.STRING },
          additionalMatches: { type: Type.ARRAY, items: { type: Type.STRING } },
          detectedSelectorsSummary: { type: Type.STRING },
          notes: { type: Type.STRING },
        },
        required: ['connectorCode', 'additionalMatches', 'detectedSelectorsSummary', 'notes'],
      },
    },
  });

  const text = response.text;
  if (!text) {
    throw new Error('Gemini returned an empty response while updating existing connector.');
  }

  const parsed = JSON.parse(text) as {
    connectorCode: string;
    additionalMatches: string[];
    detectedSelectorsSummary: string;
    notes: string;
  };

  return {
    siteSlug: existing.siteSlug,
    label: existing.label,
    id: existing.id,
    matches: [...existing.matches, ...(parsed.additionalMatches || [])],
    additionalMatches: parsed.additionalMatches || [],
    connectorCode: parsed.connectorCode,
    connectorsTsEntry: existing.existingRegistryEntry,
    detectedSelectorsSummary: parsed.detectedSelectorsSummary,
    notes: parsed.notes,
    source: 'gemini',
  };
}
