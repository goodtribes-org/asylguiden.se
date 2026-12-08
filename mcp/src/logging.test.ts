import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, instrumentTool, localeOf } from './logging';
import { captureStream } from './test-helpers';

const SENSITIVE = 'mitt personnummer är 19800101-1234 och jag ska utvisas';

test('instrumentTool logs tool, status, hits and latency — never the arguments', async () => {
  const { stream, lines } = captureStream();
  const logger = createLogger('info', stream);
  const search = instrumentTool(
    logger,
    'search_articles',
    async (args: { query: string }) => ({ hits: [args.query, args.query] }),
    (r) => r.hits.length,
  );

  await search({ query: SENSITIVE });

  const out = lines();
  assert.equal(out.length, 1);
  const entry = JSON.parse(out[0]);
  assert.equal(entry.event, 'tool_call');
  assert.equal(entry.tool, 'search_articles');
  assert.equal(entry.status, 'ok');
  assert.equal(entry.hits, 2);
  assert.equal(typeof entry.latencyMs, 'number');
  assert.equal(entry.locale, 'sv');
  assert.ok(!out[0].includes('personnummer'));
  assert.ok(!out[0].includes('19800101'));
});

test('instrumentTool logs errors by status only and re-throws', async () => {
  const { stream, lines } = captureStream();
  const logger = createLogger('info', stream);
  const failing = instrumentTool(logger, 'search_articles', async (q: string) => {
    throw new Error(`no results for ${q}`);
  });

  await assert.rejects(failing(SENSITIVE));

  const entry = JSON.parse(lines()[0]);
  assert.equal(entry.status, 'error');
  assert.equal(entry.hits, null);
  assert.ok(!lines()[0].includes('personnummer'));
});

test('locale is logged only as a member of the closed set', () => {
  assert.equal(localeOf([{ query: SENSITIVE, locale: 'ar' }]), 'ar');
  assert.equal(localeOf([{ query: SENSITIVE }]), 'sv');
  assert.equal(localeOf([{ locale: SENSITIVE }]), null);
  assert.equal(localeOf([{ locale: 'xx' }]), null);
  assert.equal(localeOf([SENSITIVE]), null);
  assert.equal(localeOf([]), null);
});
