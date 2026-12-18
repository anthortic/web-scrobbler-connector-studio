import type { GoogleGenAI } from '@google/genai';
import { getSettings } from './store';

type GenerateContentParams = Parameters<GoogleGenAI['models']['generateContent']>[0];
type LogSink = (stream: 'system' | 'stderr', text: string) => void;

let logSink: LogSink | null = null;
let activeController: AbortController | null = null;

export function setGeminiLogSink(sink: LogSink): void {
  logSink = sink;
}

function emitLog(stream: 'system' | 'stderr', text: string): void {
  if (logSink) {
    logSink(stream, text);
  }
}

export function abortActiveGeminiRequest(): boolean {
  if (activeController && !activeController.signal.aborted) {
    activeController.abort();
    emitLog('stderr', '[AI] Request cancelled by user.\n');
    return true;
  }
  return false;
}

function buildThinkingConfig(level?: string): Record<string, unknown> {
  const cfg: Record<string, unknown> = { includeThoughts: true };
  if (level === 'low') cfg.thinkingLevel = 'LOW';
  else if (level === 'medium') cfg.thinkingLevel = 'MEDIUM';
  else if (level === 'high') cfg.thinkingLevel = 'HIGH';
  return cfg;
}

export async function generateContentMonitored(
  ai: GoogleGenAI,
  params: GenerateContentParams
): Promise<{ text: string }> {
  const model = String(params.model || 'gemini-3.8-flash');
  const settings = getSettings();
  const thinkingLevel = settings.geminiThinkingLevel || 'auto';

  const controller = new AbortController();
  activeController = controller;

  const startedAt = Date.now();
  let receiptConfirmed = false;
  let outputChars = 0;
  let thoughtCount = 0;
  let lastLoggedChars = 0;
  let thoughtBuffer = '';

  const elapsedSec = () => ((Date.now() - startedAt) / 1000).toFixed(1);

  emitLog(
    'system',
    '[AI] Dispatching request to ' +
      model +
      (thinkingLevel !== 'auto' ? ' (thinking: ' + thinkingLevel + ')' : '') +
      '...\n'
  );

  const heartbeat = setInterval(() => {
    const secs = Math.floor((Date.now() - startedAt) / 1000);
    if (!receiptConfirmed) {
      emitLog('system', '[AI] Waiting for server receipt from ' + model + '... (' + secs + 's elapsed)\n');
    } else if (outputChars === 0) {
      emitLog(
        'system',
        '[AI] Still processing on ' +
          model +
          '... (' +
          secs +
          's elapsed — stream open' +
          (thoughtCount > 0 ? ', ' + thoughtCount + ' thought update(s)' : ', waiting for tokens') +
          ')\n'
      );
    } else {
      emitLog(
        'system',
        '[AI] Receiving JSON from ' +
          model +
          '... (' +
          secs +
          's elapsed | ' +
          (outputChars / 1024).toFixed(1) +
          ' KB received)\n'
      );
    }
  }, 10000);

  const flushThoughtLine = (force = false) => {
    const cleaned = thoughtBuffer.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    if (force || thoughtBuffer.includes('\n') || cleaned.length >= 110) {
      thoughtCount += 1;
      emitLog('system', '[AI Thinking] ' + cleaned.slice(0, 180) + '\n');
      thoughtBuffer = '';
    }
  };

  const openStream = async (useThinking: boolean) => {
    const baseConfig = (params.config || {}) as Record<string, unknown>;
    const nextConfig: Record<string, unknown> = {
      ...baseConfig,
      abortSignal: controller.signal,
    };
    if (useThinking) {
      nextConfig.thinkingConfig = buildThinkingConfig(thinkingLevel);
    }
    return ai.models.generateContentStream({
      ...params,
      config: nextConfig as GenerateContentParams['config'],
    });
  };

  try {
    let stream;
    try {
      stream = await openStream(true);
    } catch (err: unknown) {
      const msg = (err as Error).message || String(err);
      if (
        !controller.signal.aborted &&
        /thinking|includeThoughts|thinkingLevel|thinkingConfig/i.test(msg)
      ) {
        emitLog(
          'system',
          '[AI] Model ' + model + ' rejected thinkingConfig — retrying stream without thought summaries...\n'
        );
        stream = await openStream(false);
      } else {
        throw err;
      }
    }

    receiptConfirmed = true;
    emitLog(
      'system',
      '[OK] [AI] Receipt confirmed by ' + model + ' in ' + elapsedSec() + 's — stream open, processing...\n'
    );

    let fullJsonText = '';

    for await (const chunk of stream) {
      if (controller.signal.aborted) {
        throw new Error('AI request cancelled by user.');
      }

      const rawChunk = chunk as {
        text?: string;
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string; thought?: boolean }>;
          };
        }>;
      };

      const parts = rawChunk.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts) && parts.length > 0) {
        for (const part of parts) {
          if (!part.text) continue;
          if (part.thought) {
            thoughtBuffer += part.text;
            flushThoughtLine(false);
          } else {
            flushThoughtLine(true);
            fullJsonText += part.text;
            outputChars += part.text.length;
          }
        }
      } else if (typeof rawChunk.text === 'string' && rawChunk.text) {
        fullJsonText += rawChunk.text;
        outputChars += rawChunk.text.length;
      }

      if (outputChars - lastLoggedChars >= 2048) {
        lastLoggedChars = outputChars;
        emitLog(
          'system',
          '[AI] Streaming output... ' +
            (outputChars / 1024).toFixed(1) +
            ' KB received (' +
            elapsedSec() +
            's)\n'
        );
      }
    }

    flushThoughtLine(true);
    emitLog(
      'system',
      '[OK] [AI] Completed response from ' +
        model +
        ' (' +
        (outputChars / 1024).toFixed(1) +
        ' KB in ' +
        elapsedSec() +
        's)\n'
    );

    return { text: fullJsonText };
  } catch (err: unknown) {
    if (controller.signal.aborted) {
      throw new Error('AI request cancelled by user.');
    }
    throw err;
  } finally {
    clearInterval(heartbeat);
    if (activeController === controller) {
      activeController = null;
    }
  }
}
