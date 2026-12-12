import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { Config, TargetLocale } from './config';
import { TARGET_LOCALES } from './config';
import type { Unit } from './content';
import { buildUserMessage, OUTPUT_SCHEMA } from './prompt';

type BatchRequest = Anthropic.Messages.BatchCreateParams.Request;
type BatchResponse = Anthropic.Messages.MessageBatchIndividualResponse;

/**
 * Batch requests and results (#15 criteria 1, 2 and 5).
 *
 * custom_id is `<documentId>_<locale>`. Results come back in any order, so
 * they are always matched on it, never on position. A translate job is unique
 * per document (it is only queued for `sv`), so documentId names the job.
 */

const DOCUMENT_ID = /^[A-Za-z0-9-]{1,56}$/;

export function customId(documentId: string, locale: TargetLocale): string {
  if (!DOCUMENT_ID.test(documentId)) throw new Error('documentId cannot be used in a custom_id');
  return `${documentId}_${locale}`;
}

export function parseCustomId(id: string): { documentId: string; locale: TargetLocale } | null {
  const at = id.lastIndexOf('_');
  if (at <= 0) return null;
  const documentId = id.slice(0, at);
  const locale = id.slice(at + 1) as TargetLocale;
  if (!DOCUMENT_ID.test(documentId) || !TARGET_LOCALES.includes(locale)) return null;
  return { documentId, locale };
}

export function buildRequest(
  config: Pick<Config, 'TRANSLATOR_MODEL' | 'TRANSLATOR_MAX_TOKENS' | 'TRANSLATOR_EFFORT'>,
  system: string,
  documentId: string,
  locale: TargetLocale,
  units: readonly Unit[],
): BatchRequest {
  return {
    custom_id: customId(documentId, locale),
    params: {
      model: config.TRANSLATOR_MODEL,
      max_tokens: config.TRANSLATOR_MAX_TOKENS,
      // One cache entry for the whole run (prompt.ts). 1 h, not the default
      // 5 min: a batch is processed over minutes to hours. No `thinking` —
      // depth is set with effort, never by disabling thinking (beslutslogg 16).
      // No `fallbacks`: the Batches API rejects it; a refusal is handled per
      // document in classifyResult instead.
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral', ttl: '1h' } }],
      output_config: {
        effort: config.TRANSLATOR_EFFORT,
        format: { type: 'json_schema', schema: OUTPUT_SCHEMA as unknown as Record<string, unknown> },
      },
      messages: [{ role: 'user', content: buildUserMessage(locale, units) }],
    },
  };
}

const TranslationSchema = z.object({
  units: z.array(z.object({ id: z.number().int(), parts: z.array(z.string()) })),
});

/** The translation if it covers every unit with the same number of parts, else null. */
export function validateTranslation(json: unknown, units: readonly Unit[]): Map<number, string[]> | null {
  const parsed = TranslationSchema.safeParse(json);
  if (!parsed.success) return null;
  const byId = new Map<number, string[]>();
  for (const unit of parsed.data.units) {
    if (byId.has(unit.id)) return null;
    byId.set(unit.id, unit.parts);
  }
  if (byId.size !== units.length) return null;
  for (const unit of units) {
    const parts = byId.get(unit.id);
    if (!parts || parts.length !== unit.parts.length) return null;
    if (parts.some((p, i) => p.trim() === '' && unit.parts[i].trim() !== '')) return null;
  }
  return byId;
}

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  thinkingTokens: number;
};

/**
 * What one result means. `retry` = worth another batch later; `fail` = the
 * same input would give the same answer, so a human has to look. Reasons are
 * short codes for logs and `last_error` — never text from the answer.
 */
export type Outcome =
  | { kind: 'ok'; translations: Map<number, string[]>; usage: Usage }
  | { kind: 'retry'; reason: string; usage?: Usage }
  | { kind: 'fail'; reason: string; usage?: Usage };

function usageOf(message: Anthropic.Messages.Message): Usage {
  const u = message.usage;
  return {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    thinkingTokens: u.output_tokens_details?.thinking_tokens ?? 0,
  };
}

export function classifyResult(response: BatchResponse, units: readonly Unit[]): Outcome {
  const result = response.result;
  switch (result.type) {
    case 'succeeded': {
      const message = result.message;
      const usage = usageOf(message);
      // stop_reason before content: a refusal has empty or partial content.
      if (message.stop_reason === 'refusal') {
        // Not retried: the same text gets the same answer, and `fallbacks`
        // is not available on the Batches API. A human translates it.
        const category = message.stop_details?.category ?? 'unknown';
        return { kind: 'fail', reason: `refusal:${category}`, usage };
      }
      if (message.stop_reason === 'max_tokens') {
        return { kind: 'fail', reason: 'max_tokens', usage };
      }
      const text = message.content.find((b): b is Anthropic.Messages.TextBlock => b.type === 'text');
      if (!text) return { kind: 'retry', reason: 'no_text', usage };
      let json: unknown;
      try {
        json = JSON.parse(text.text);
      } catch {
        return { kind: 'retry', reason: 'invalid_json', usage };
      }
      const translations = validateTranslation(json, units);
      // Right shape, wrong unit/part count: rebuilding the tree would corrupt it.
      if (!translations) return { kind: 'retry', reason: 'unit_mismatch', usage };
      return { kind: 'ok', translations, usage };
    }
    case 'errored': {
      const type = result.error?.error?.type ?? 'unknown';
      // A malformed request fails the same way next time.
      if (type === 'invalid_request_error') return { kind: 'fail', reason: `errored:${type}` };
      return { kind: 'retry', reason: `errored:${type}` };
    }
    case 'expired':
      return { kind: 'retry', reason: 'expired' };
    case 'canceled':
      return { kind: 'retry', reason: 'canceled' };
    default:
      return { kind: 'retry', reason: 'unknown_result' };
  }
}
