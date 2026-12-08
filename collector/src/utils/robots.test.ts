import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPathAllowed, matchesRule, parseRobots, productToken } from './robots';

// The rules Migrationsverket and the Sitevision-based authority sites publish.
const MIGRATIONSVERKET = `
User-agent: *
Disallow: /*/flikar/
Disallow: /*.html.printable
Disallow: /*;jsessionid=*
`;

test('wildcard rules deny what a prefix match would have allowed', () => {
  const rules = parseRobots(MIGRATIONSVERKET);
  assert.equal(isPathAllowed(rules, '/du-vill-ansoka/x/flikar/ansok.html'), false);
  assert.equal(isPathAllowed(rules, '/du-vill-ansoka/x.html'), true);
  assert.equal(isPathAllowed(rules, '/a.html.printable'), false);
  assert.equal(isPathAllowed(rules, '/sida.html;jsessionid=ABC123'), false);
});

test('$ anchors the end, everything else is literal', () => {
  assert.equal(matchesRule('/*.pdf$', '/a/b.pdf'), true);
  assert.equal(matchesRule('/*.pdf$', '/a/b.pdf?x=1'), false);
  assert.equal(matchesRule('/a.b', '/aXb'), false);
  assert.equal(matchesRule('/search?q=', '/search?q=x'), true);
});

test('longest rule wins and Allow wins a tie', () => {
  const rules = parseRobots(`User-agent: *\nDisallow: /a/\nAllow: /a/public/\nDisallow: /b\nAllow: /b`);
  assert.equal(isPathAllowed(rules, '/a/secret'), false);
  assert.equal(isPathAllowed(rules, '/a/public/page'), true);
  assert.equal(isPathAllowed(rules, '/b/x'), true);
});

test('consecutive User-agent lines form one group', () => {
  const rules = parseRobots(
    `User-agent: googlebot\nUser-agent: *\nDisallow: /private/\n\nUser-agent: bingbot\nDisallow: /`,
  );
  assert.equal(isPathAllowed(rules, '/private/x'), false);
  // The bingbot group's Disallow: / is not ours.
  assert.equal(isPathAllowed(rules, '/public'), true);
});

test('a group naming us replaces the wildcard group, even when it allows everything', () => {
  const token = productToken();
  assert.equal(token, 'asylguiden.se-collector');
  const rules = parseRobots(`User-agent: *\nDisallow: /\n\nUser-agent: ${token}\nDisallow:\nCrawl-delay: 5`);
  assert.equal(isPathAllowed(rules, '/anything'), true);
  assert.equal(rules.crawlDelaySeconds, 5);
});

test('a group for "Mozilla" is not addressed to us', () => {
  const rules = parseRobots(`User-agent: Mozilla\nDisallow: /\n\nUser-agent: *\nDisallow: /x`);
  assert.equal(isPathAllowed(rules, '/page'), true);
  assert.equal(isPathAllowed(rules, '/x/page'), false);
});
