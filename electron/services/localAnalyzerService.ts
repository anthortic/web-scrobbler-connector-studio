import type {
  ConnectorIssue,
  DomCaptureResult,
  GeneratedConnectorPayload,
} from '../../shared/types';

export const LOCAL_CONFIDENCE_THRESHOLD = 75;

function deriveSiteIdentity(urlStr: string, pageTitle: string): {
  siteSlug: string;
  id: string;
  label: string;
  matches: string[];
} {
  let hostname = 'custom-site';
  try {
    hostname = new URL(urlStr).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    // fallback
  }

  const rootPart = hostname.split('.')[0] || 'site';
  const siteSlug = rootPart.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'site';
  const id = siteSlug.replace(/-/g, '');

  const cleanTitle = (pageTitle || '')
    .split(/[|–—·]/)[0]
    .replace(/\s+/g, ' ')
    .trim();
  const label =
    cleanTitle && cleanTitle.length >= 2 && cleanTitle.length <= 36
      ? cleanTitle
      : rootPart.charAt(0).toUpperCase() + rootPart.slice(1);

  const matches = [`*://${hostname}/*`, `*://*.${hostname}/*`];
  return { siteSlug, id, label, matches };
}

function escapeSingle(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function tryGenerateConnectorLocally(params: {
  issue: ConnectorIssue;
  capture: DomCaptureResult;
  allowLowConfidence?: boolean;
}): { payload: GeneratedConnectorPayload | null; confidence: number; reasonSummary: string } {
  const analysis = params.capture.localAnalysis;
  if (!analysis) {
    return {
      payload: null,
      confidence: 0,
      reasonSummary: 'No local DOM analysis telemetry available',
    };
  }

  const reasonSummary = analysis.reasons.join('; ') || 'No local pattern matched';
  const meetsThreshold = analysis.confidence >= LOCAL_CONFIDENCE_THRESHOLD;

  if (!meetsThreshold && !params.allowLowConfidence) {
    return {
      payload: null,
      confidence: analysis.confidence,
      reasonSummary,
    };
  }

  if (!analysis.artistTrackSelector && !(analysis.artistSelector && analysis.trackSelector)) {
    return {
      payload: null,
      confidence: analysis.confidence,
      reasonSummary: `${reasonSummary} (missing track/artist selectors)`,
    };
  }

  const { siteSlug, id, label, matches } = deriveSiteIdentity(
    params.capture.url,
    params.capture.title
  );

  const lines: string[] = ['export {};', ''];

  lines.push(`Connector.playerSelector = '${escapeSingle(analysis.playerSelector || 'body')}';`);
  lines.push('');

  if (analysis.artistSelector && analysis.trackSelector) {
    lines.push(`Connector.artistSelector = '${escapeSingle(analysis.artistSelector)}';`);
    lines.push(`Connector.trackSelector = '${escapeSingle(analysis.trackSelector)}';`);
  } else if (analysis.artistTrackSelector) {
    lines.push(`Connector.artistTrackSelector = '${escapeSingle(analysis.artistTrackSelector)}';`);
  }

  if (analysis.albumSelector) {
    lines.push(`Connector.albumSelector = '${escapeSingle(analysis.albumSelector)}';`);
  }
  if (analysis.trackArtSelector) {
    lines.push(`Connector.trackArtSelector = '${escapeSingle(analysis.trackArtSelector)}';`);
  }
  if (analysis.currentTimeSelector) {
    lines.push(`Connector.currentTimeSelector = '${escapeSingle(analysis.currentTimeSelector)}';`);
  }
  if (analysis.durationSelector) {
    lines.push(`Connector.durationSelector = '${escapeSingle(analysis.durationSelector)}';`);
  }

  if (analysis.pauseButtonSelector) {
    lines.push('');
    lines.push(`Connector.pauseButtonSelector = '${escapeSingle(analysis.pauseButtonSelector)}';`);
  } else if (analysis.playButtonSelector) {
    lines.push('');
    lines.push(`Connector.playButtonSelector = '${escapeSingle(analysis.playButtonSelector)}';`);
  } else if (analysis.playingStateSelector) {
    lines.push('');
    lines.push(`Connector.isPlaying = () => Boolean(document.querySelector('${escapeSingle(analysis.playingStateSelector)}'));`);
  } else if (analysis.hasActiveAudioElement) {
    lines.push('');
    lines.push('Connector.isPlaying = () => {');
    lines.push("	const media = document.querySelector<HTMLMediaElement>('audio, video');");
    lines.push('	return Boolean(media && !media.paused && !media.ended);');
    lines.push('};');
  }

  const connectorCode = lines.join('\n') + '\n';

  const summaryLines = [
    `Strategy: ${analysis.strategy}${analysis.platformName ? ` (${analysis.platformName})` : ''}`,
    analysis.matchedConnectorFile
      ? `Matched Repo Connector: src/connectors/${analysis.matchedConnectorFile}`
      : '',
    analysis.minedConnectorCount
      ? `Repo Pattern Bank: ${analysis.minedConnectorCount} local connectors indexed`
      : '',
    `Confidence: ${analysis.confidence}%`,
    ...analysis.reasons.map((r) => `- ${r}`),
    analysis.sampleArtist ? `- Sample Artist: ${analysis.sampleArtist}` : '',
    analysis.sampleTrack ? `- Sample Track: ${analysis.sampleTrack}` : '',
  ].filter(Boolean);

  const payload: GeneratedConnectorPayload = {
    siteSlug,
    label,
    id,
    matches,
    connectorCode,
    connectorsTsEntry: `{ label: '${escapeSingle(label)}', matches: ${JSON.stringify(matches)}, js: '${siteSlug}.ts', id: '${id}' },`,
    detectedSelectorsSummary: summaryLines.join('\n'),
    notes:
      'Generated locally without calling Gemini API. Test playback & pause state in Firefox; click "Retry with Gemini" if selectors need deeper analysis.',
    source: 'local',
    confidence: analysis.confidence,
  };

  return {
    payload,
    confidence: analysis.confidence,
    reasonSummary,
  };
}
