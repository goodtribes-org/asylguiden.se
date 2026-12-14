import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRequest, classifyResult, customId, parseCustomId, validateTranslation } from './batch';
import { parseConfig } from './config';
import type { Unit } from './content';
import { buildSystemPrompt, normaliseTerms } from './prompt';
import { testConfig } from './test-helpers';

const UNITS: Unit[] = [
  { id: 0, parts: ['Titel'] },
  { id: 1, parts: ['Kontakta ', 'Migrationsverket', '.'] },
];

function succeeded(text: string, stop: string = 'end_turn', extra: Record<string, unknown> = {}): any {
  return {
    custom_id: 'doc1_en',
    result: {
      type: 'succeeded',
      message: {
        stop_reason: stop,
        stop_details: null,
        content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }],
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, output_tokens_details: { thinking_tokens: 2 } },
        ...extra,
      },
    },
  };
}

const GOOD = JSON.stringify({ units: [{ id: 1, parts: ['Contact ', 'Migrationsverket', '.'] }, { id: 0, parts: ['Title'] }] });

test('custom_id round-trips (documentId, locale) and rejects anything else', () => {
  assert.equal(customId('abc123def', 'en'), 'abc123def_en');
  assert.deepEqual(parseCustomId('abc123def_en'), { documentId: 'abc123def', locale: 'en' });
  assert.deepEqual(parseCustomId('abc123def_uk'), { documentId: 'abc123def', locale: 'uk' });
  assert.equal(parseCustomId('abc_sv'), null);
  assert.equal(parseCustomId('nolocale'), null);
  assert.throws(() => customId('bad id!', 'en'));
});

test('request: model, effort, structured output, 1 h cache on the system block, no fallbacks or thinking', () => {
  const req = buildRequest(testConfig(), 'SYSTEM', 'doc1', 'en', UNITS);
  assert.equal(req.custom_id, 'doc1_en');
  const p = req.params as any;
  assert.equal(p.model, 'claude-sonnet-5-5');
  assert.equal(p.output_config.effort, 'low');
  assert.equal(p.output_config.format.type, 'json_schema');
  assert.deepEqual(p.system[0].cache_control, { type: 'ephemeral', ttl: '1h' });
  assert.equal('fallbacks' in p, false);
  assert.equal('thinking' in p, false);
  assert.match(p.messages[0].content, /Target language: English \(en\)/);
});

test('the system prompt is identical for every locale and sorted', () => {
  const terms = normaliseTerms(['Skatteverket', ' BankID ', 'Migrationsverket', 'BankID', 'Ändra']);
  assert.deepEqual(terms, ['BankID', 'Migrationsverket', 'Skatteverket', 'Ändra']);
  const a = buildRequest(testConfig(), buildSystemPrompt(terms), 'doc1', 'en', UNITS);
  const b = buildRequest(testConfig(), buildSystemPrompt([...terms].reverse().sort()), 'doc2', 'ar', UNITS);
  assert.deepEqual((a.params as any).system, (b.params as any).system);
});

test('valid answer in any unit order is accepted', () => {
  const out = classifyResult(succeeded(GOOD), UNITS);
  assert.equal(out.kind, 'ok');
  if (out.kind === 'ok') {
    assert.deepEqual(out.translations.get(0), ['Title']);
    assert.equal(out.usage.cacheReadTokens, 900);
    assert.equal(out.usage.thinkingTokens, 2);
  }
});

test('refusal is checked before content and is a per-document failure, not a retry', () => {
  const out = classifyResult(succeeded('', 'refusal', { stop_details: { type: 'refusal', category: 'cyber' } }), UNITS);
  assert.deepEqual([out.kind, (out as any).reason], ['fail', 'refusal:cyber']);
});

test('truncation, bad JSON and unit mismatch are caught', () => {
  assert.equal(classifyResult(succeeded(GOOD, 'max_tokens'), UNITS).kind, 'fail');
  assert.deepEqual([classifyResult(succeeded('{not json'), UNITS)].map((o) => [o.kind, (o as any).reason]), [['retry', 'invalid_json']]);
  const fewer = JSON.stringify({ units: [{ id: 0, parts: ['Title'] }] });
  assert.equal((classifyResult(succeeded(fewer), UNITS) as any).reason, 'unit_mismatch');
  const parts = JSON.stringify({ units: [{ id: 0, parts: ['Title'] }, { id: 1, parts: ['Contact Migrationsverket.'] }] });
  assert.equal((classifyResult(succeeded(parts), UNITS) as any).reason, 'unit_mismatch');
});

test('validateTranslation rejects duplicates and emptied parts', () => {
  assert.equal(validateTranslation({ units: [{ id: 0, parts: ['a'] }, { id: 0, parts: ['b'] }] }, [{ id: 0, parts: ['x'] }]), null);
  assert.equal(validateTranslation({ units: [{ id: 0, parts: [' '] }] }, [{ id: 0, parts: ['x'] }]), null);
});

test('errored / expired / canceled', () => {
  const errored = (type: string): any => ({ custom_id: 'd_en', result: { type: 'errored', error: { type: 'error', error: { type, message: '' } } } });
  assert.equal(classifyResult(errored('invalid_request_error'), UNITS).kind, 'fail');
  assert.equal(classifyResult(errored('overloaded_error'), UNITS).kind, 'retry');
  assert.equal(classifyResult({ custom_id: 'd_en', result: { type: 'expired' } } as any, UNITS).kind, 'retry');
  assert.equal(classifyResult({ custom_id: 'd_en', result: { type: 'canceled' } } as any, UNITS).kind, 'retry');
});

test('config: key required unless dry run; locales parsed and validated', () => {
  const base = { STRAPI_API_TOKEN: 't', DATABASE_USERNAME: 'u' };
  assert.throws(() => parseConfig({ ...base }));
  const dry = parseConfig({ ...base, TRANSLATOR_DRY_RUN: 'true' });
  assert.equal(dry.TRANSLATOR_DRY_RUN, true);
  assert.deepEqual(dry.TRANSLATOR_TARGET_LOCALES, ['en']);
  assert.equal(dry.TRANSLATOR_MODEL, 'claude-sonnet-5-5');
  const all = parseConfig({ ...base, ANTHROPIC_API_KEY: 'k', TRANSLATOR_TARGET_LOCALES: 'en, ar,en,uk' });
  assert.deepEqual(all.TRANSLATOR_TARGET_LOCALES, ['en', 'ar', 'uk']);
  assert.throws(() => parseConfig({ ...base, ANTHROPIC_API_KEY: 'k', TRANSLATOR_TARGET_LOCALES: 'sv' }));
  assert.throws(() => parseConfig({ STRAPI_API_TOKEN: 't', TRANSLATOR_DRY_RUN: 'true' }), /DATABASE/);
});
