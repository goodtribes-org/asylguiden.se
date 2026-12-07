// The three ways the eval can reach retrieval (#21). Each turns a query into a
// list of normalised hits: { contentType, slug, stepKey, title, provenance, rank }.
//
//   mcp         POST tools/call search_knowledge on the MCP server (#23) — what the
//               chat uses. Also the only backend that runs tool-cases.yaml.
//   search-api  GET <site>/api/search — the website's search box, i.e. the
//               frontend's own searchContent() (frontend/src/lib/meilisearch.ts).
//   meili       Meilisearch `content` index directly, with the same filters as the
//               two above. For when only the index is up; it skips the MCP server's
//               "still published in Strapi?" check.
//
// Credentials come from the environment only and are never printed. Query text
// is sent to the endpoint under test and nowhere else; nothing is logged.

const COMMUNITY_STATUS = 'community';

function provenanceOfIndexHit(hit) {
  return hit.contentType === 'community-tip' || hit.verificationStatus === COMMUNITY_STATUS ? 'community' : 'official';
}

function fromIndexHits(hits) {
  return hits.map((h, i) => ({
    contentType: h.contentType,
    slug: h.slug ?? null,
    stepKey: h.stepKey ?? null,
    title: h.title ?? null,
    provenance: provenanceOfIndexHit(h),
    rank: i + 1,
  }));
}

function quote(value) {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** fetch with a retry on 429 (the MCP server rate-limits per token: 60/min by default). */
async function fetchWithRetry(url, init, { retries = 5 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    if (res.status !== 429 || attempt >= retries) return res;
    const wait = Number(res.headers.get('retry-after'));
    await sleep((Number.isFinite(wait) && wait > 0 ? wait : 5) * 1000);
  }
}

async function failOnHttp(res, what) {
  if (res.ok) return;
  const body = (await res.text()).slice(0, 200);
  throw new Error(`${what}: HTTP ${res.status} ${body}`);
}

// ── Meilisearch ──────────────────────────────────────────────────────────────

export function meiliBackend({ host, key, country = 'se' }) {
  const base = host.replace(/\/+$/, '');
  return {
    name: `meili ${base}`,
    supportsTools: false,
    async search(q, locale, k) {
      // Same filter as frontend searchContent() and MCP search_knowledge.
      const filter = [`locale = ${quote(locale)}`];
      filter.push(country === 'se' ? `(country = ${quote(country)} OR country IS NULL)` : `country = ${quote(country)}`);
      const res = await fetchWithRetry(`${base}/indexes/content/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({
          q,
          filter,
          limit: k,
          attributesToRetrieve: ['contentType', 'slug', 'stepKey', 'title', 'verificationStatus'],
        }),
      });
      await failOnHttp(res, 'meilisearch');
      return fromIndexHits((await res.json()).hits ?? []);
    },
  };
}

// ── Website search API ───────────────────────────────────────────────────────

export function searchApiBackend({ base, country = 'se' }) {
  const root = base.replace(/\/+$/, '');
  return {
    name: `search-api ${root}`,
    supportsTools: false,
    async search(q, locale, k) {
      const url = new URL(`${root}/api/search`);
      url.search = new URLSearchParams({ q, locale, country, hitsPerPage: String(k) }).toString();
      const res = await fetchWithRetry(url, { headers: { Accept: 'application/json' } });
      await failOnHttp(res, 'search api');
      return fromIndexHits((await res.json()).hits ?? []);
    },
  };
}

// ── MCP ──────────────────────────────────────────────────────────────────────

const MCP_PROTOCOL = '2025-06-18';

/** Parse a JSON-RPC response that may come as JSON or as an SSE stream. */
async function rpcBody(res) {
  const type = res.headers.get('content-type') ?? '';
  const raw = await res.text();
  if (type.includes('text/event-stream')) {
    const data = raw
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .filter(Boolean);
    return JSON.parse(data[data.length - 1]);
  }
  return JSON.parse(raw);
}

export function mcpBackend({ url, token }) {
  let nextId = 1;
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': MCP_PROTOCOL,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  async function rpc(method, params) {
    const res = await fetchWithRetry(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    });
    await failOnHttp(res, `mcp ${method}`);
    const body = await rpcBody(res);
    if (body.error) throw new Error(`mcp ${method}: ${body.error.message ?? JSON.stringify(body.error)}`);
    return body.result;
  }

  async function callTool(name, args) {
    const result = await rpc('tools/call', { name, arguments: args });
    const text = result?.content?.find((c) => c.type === 'text')?.text;
    if (result?.isError) throw new Error(`${name}: ${text ?? 'tool error'}`);
    if (typeof text !== 'string') throw new Error(`${name}: no text content in result`);
    return JSON.parse(text);
  }

  return {
    name: `mcp ${url}`,
    supportsTools: true,
    async init() {
      // Stateless server: no session to keep, but the handshake checks the
      // token and that this is an MCP endpoint before the run starts.
      await rpc('initialize', {
        protocolVersion: MCP_PROTOCOL,
        capabilities: {},
        clientInfo: { name: 'asylguiden-retrieval-eval', version: '1' },
      });
    },
    callTool,
    async search(q, locale, k) {
      const r = await callTool('search_knowledge', { query: q, locale, limit: Math.min(k, 8) });
      // Official and community come back as separate lists (#23) and their
      // relative order is not exposed, so a hit is ranked within its own list.
      // The list a hit sits in IS its provenance as the chat will see it.
      const view = (list, provenance) =>
        (list ?? []).map((h, i) => ({
          contentType: h.contentType,
          slug: h.contentType === 'step' || h.contentType === 'community-tip' ? h.guide?.slug ?? h.slug : h.slug,
          stepKey: h.guide?.stepKey ?? null,
          title: h.title ?? null,
          provenance,
          // What the hit itself claims, to catch a list/label mismatch.
          labelled: h.provenance?.provenanceType ?? null,
          rank: i + 1,
        }));
      const hits = [...view(r.official, 'official'), ...view(r.community, 'community')];
      for (const h of hits) {
        if (h.labelled && h.labelled !== h.provenance) h.provenance = 'mismatch';
      }
      return hits;
    },
  };
}
