/**
 * Tests for the knowledge-base helpers (#26): tool list, hit counts, source cards.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { countHits, selectSources, sourcesOf, toClaudeTools } from "./knowledge.ts";
import { knowledgeBase } from "./mcp.ts";

const official = (over: Record<string, unknown> = {}) => ({
  provenanceType: "official",
  verificationStatus: "verified",
  trustLabel: "Verified",
  sourceUrl: "https://www.skatteverket.se/personnummer",
  sourceAuthority: "Skatteverket",
  lastVerifiedAt: "2026-11-02",
  ...over,
});
const community = {
  provenanceType: "community",
  verificationStatus: "community",
  trustLabel: "Others in the same situation say",
  sourceUrl: null,
  sourceAuthority: null,
  lastVerifiedAt: null,
};

test("tools are sorted by name and carry only Claude fields", () => {
  const schema = { type: "object", properties: { q: { type: "string" } }, required: ["q"] };
  const mcp = [
    { name: "search_knowledge", description: "Search", inputSchema: schema, annotations: { readOnlyHint: true } },
    { name: "explain_concept", description: "Explain", inputSchema: schema },
    { name: "get_guide", inputSchema: schema },
  ];
  const tools = toClaudeTools(mcp);
  assert.deepEqual(
    tools.map((t) => t.name),
    ["explain_concept", "get_guide", "search_knowledge"],
  );
  assert.deepEqual(Object.keys(tools[2]).sort(), ["description", "input_schema", "name"]);
  assert.equal("description" in tools[1], false);
  // Same input in another order → the same bytes (the cached prefix).
  assert.equal(JSON.stringify(toClaudeTools([...mcp].reverse())), JSON.stringify(tools));
});

test("hits are counted like the MCP server counts them", () => {
  assert.equal(countHits({ official: [{}, {}], community: [{}] }), 3);
  assert.equal(countHits({ official: [], community: [] }), 0);
  assert.equal(countHits({ found: true, authorities: [{}, {}] }), 2);
  assert.equal(countHits({ countries: [{}, {}, {}, {}] }), 4);
  assert.equal(countHits({ found: true, title: "x" }), 1);
  assert.equal(countHits({ found: false }), 0);
  assert.equal(countHits("not json"), null);
  assert.equal(countHits({ something: 1 }), null);
});

test("source cards come from official provenance only, never from community tips", () => {
  const guide = {
    found: true,
    title: "Skaffa personnummer",
    link: "/sv/se/guides/skaffa-personnummer",
    provenance: official(),
    prerequisiteGuides: [{ title: "Other", slug: "other" }],
    community: [{ text: "Gå tidigt", provenance: community }],
  };
  assert.deepEqual(sourcesOf(guide), [
    {
      title: "Skaffa personnummer",
      url: "/sv/se/guides/skaffa-personnummer",
      authority: "Skatteverket",
      lastVerifiedAt: "2026-11-02",
      verificationStatus: "verified",
    },
  ]);

  const search = {
    official: [
      { title: "A", link: "/sv/se/articles/a", provenance: official({ lastVerifiedAt: null }) },
      { title: "No link", link: null, provenance: official({ sourceUrl: "javascript:alert(1)" }) },
    ],
    community: [{ title: "Tip", link: "/sv/se/tips/1", provenance: community }],
  };
  const cards = sourcesOf(search);
  assert.deepEqual(
    cards.map((c) => c.url),
    ["/sv/se/articles/a"],
  );
  assert.equal(cards[0].lastVerifiedAt, null);

  // An authority has no page: its source URL or website is the link.
  const authority = {
    authorities: [{ name: "Skatteverket", link: null, website: "https://skatteverket.se", provenance: official() }],
  };
  assert.equal(sourcesOf(authority)[0].url, "https://www.skatteverket.se/personnummer");
});

test("cited links first, then direct lookups; search hits only when nothing else", () => {
  const card = (url: string) => ({ title: url, url });
  const collected = [
    { tool: "search_knowledge", sources: [card("/s/1"), card("/s/2"), card("/s/3"), card("/s/4")] },
    { tool: "get_guide", sources: [card("/g/1"), card("/s/2")] },
  ];
  assert.deepEqual(
    selectSources(collected, "See /s/3 for details.", 6).map((c) => c.url),
    ["/s/3", "/g/1"],
  );
  assert.deepEqual(
    selectSources([collected[0]], "No links here.", 6).map((c) => c.url),
    ["/s/1", "/s/2", "/s/3"],
  );
  assert.deepEqual(selectSources([], "x", 6), []);
  assert.equal(selectSources(collected, "/s/1 /s/2 /s/3 /s/4", 2).length, 2);
});

const savedUrl = process.env.MCP_URL;
const savedToken = process.env.MCP_TOKEN;
afterEach(() => {
  if (savedUrl === undefined) delete process.env.MCP_URL;
  else process.env.MCP_URL = savedUrl;
  if (savedToken === undefined) delete process.env.MCP_TOKEN;
  else process.env.MCP_TOKEN = savedToken;
});

test("the knowledge base is off unless both MCP_URL and MCP_TOKEN are set", () => {
  delete process.env.MCP_URL;
  delete process.env.MCP_TOKEN;
  assert.equal(knowledgeBase(), null);
  process.env.MCP_URL = "http://asylguiden-mcp:3100/mcp";
  assert.equal(knowledgeBase(), null);
  process.env.MCP_TOKEN = "   ";
  assert.equal(knowledgeBase(), null);
  process.env.MCP_TOKEN = "t".repeat(40);
  const kb = knowledgeBase();
  assert.ok(kb);
  assert.equal(knowledgeBase(), kb, "one instance per configuration");
});
