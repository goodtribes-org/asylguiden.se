# 🚀 Getting started with Strapi

Strapi comes with a full featured [Command Line Interface](https://docs.strapi.io/dev-docs/cli) (CLI) which lets you scaffold and manage your project in seconds.

### `develop`

Start your Strapi application with autoReload enabled. [Learn more](https://docs.strapi.io/dev-docs/cli#strapi-develop)

```
npm run develop
# or
yarn develop
```

### `start`

Start your Strapi application with autoReload disabled. [Learn more](https://docs.strapi.io/dev-docs/cli#strapi-start)

```
npm run start
# or
yarn start
```

### `build`

Build your admin panel. [Learn more](https://docs.strapi.io/dev-docs/cli#strapi-build)

```
npm run build
# or
yarn build
```

## ⚙️ Deployment

Strapi gives you many possible deployment options for your project including [Strapi Cloud](https://cloud.strapi.io). Browse the [deployment section of the documentation](https://docs.strapi.io/dev-docs/deployment) to find the best solution for your use case.

```
yarn strapi deploy
```

## 📚 Learn more

- [Resource center](https://strapi.io/resource-center) - Strapi resource center.
- [Strapi documentation](https://docs.strapi.io) - Official Strapi documentation.
- [Strapi tutorials](https://strapi.io/tutorials) - List of tutorials made by the core team and the community.
- [Strapi blog](https://strapi.io/blog) - Official Strapi blog containing articles made by the Strapi team and the community.
- [Changelog](https://strapi.io/changelog) - Find out about the Strapi product updates, new features and general improvements.

Feel free to check out the [Strapi GitHub repository](https://github.com/strapi/strapi). Your feedback and contributions are welcome!

## ✨ Community

- [Discord](https://discord.strapi.io) - Come chat with the Strapi community including the core team.
- [Forum](https://forum.strapi.io/) - Place to discuss, ask questions and find answers, show your Strapi project and get feedback or just talk with other Community members.
- [Awesome Strapi](https://github.com/strapi/awesome-strapi) - A curated list of awesome things related to Strapi.

## Seeding and data migrations

**Seed data and backfills live in `bootstrap()` in `src/index.ts`, not in `database/migrations/`.**

Strapi runs `database/migrations/` *before* `bootstrap()`. A migration that depends on
seeded rows therefore runs before those rows exist, finds nothing, no-ops — and is then
recorded as already run, so it never applies. `bootstrap()` runs after the schema is
synced and the database is ready, which removes the ordering question entirely.

Two rules for anything added there:

- **Idempotent.** It runs on every start. Match on a natural key (`country.code`) and
  skip what already exists; never blindly insert or overwrite values edited in admin.
- **Never throw.** A rejected promise in `bootstrap()` stops the server from starting.
  Catch, log via `strapi.log.error`, and continue — a missing seed row can be added by
  hand, a backend that will not boot cannot.

`database/migrations/` is still the right place for schema-level changes that Strapi's
own schema sync does not cover (renaming a column, backfilling a value that has no
dependency on seeded content).

---

## Search index (Meilisearch)

Everything searchable — articles, guides, guide steps, concepts, authorities, FAQs and
community tips — lives in **one** Meilisearch index, `content`, told apart by a
`contentType` field. The index settings (filterable and searchable attributes, stop words) are
code, in `src/search/documents.ts`; nothing has to be clicked in the Meilisearch admin
panel.

- **On boot** the backend indexes any searchable type the index does not have yet
  (fresh volume, renamed index), re-applies the settings if they drifted, and removes
  documents whose entry is no longer published.
- **On every write** `src/search/sync.ts` replaces the entry's documents (every
  locale, and a guide's step documents) with what is published, once the database
  transaction has committed. Only published content is indexed. The Meilisearch
  plugin's own lifecycle hooks are switched off for these types
  (`src/extensions/meilisearch`): in Strapi 5 they fail on unpublish and leave the
  entry searchable (#78). The plugin is still what indexes a whole type.
- **Manual rebuild:** `npm run search:reindex` also removes documents of unpublished
  content; add `-- --fresh` to drop the index first, e.g. after a wiped volume.
  Run it where the backend runs, with the same environment; it waits for Meilisearch and prints the document count.

To make a new content type searchable, add it to `SEARCHABLE_CONTENT_TYPES` in
`src/search/documents.ts` and add its label to the frontend messages (`search.types`).

**Questions, not only keywords (#88).** Meilisearch v1.6 relaxes a query only by
dropping words from its end, so in "hur får jag personnummer" the subject went first.
Two things handle that: Swedish and English function words (`hur`, `vad`, `jag`,
`what`, `is`, …) are `stopWords` in the index settings, and when a query finds
nothing at all, the frontend's `searchContent()` and the MCP `search_knowledge` tool
retry it without its leading words (`frontend/src/lib/search-fallback.ts`). A query that finds something is never
retried. Changing the stop-word list re-indexes the whole index once, on the next
backend start.

## Content job queue (#12)

Publishing a guide, concept, authority or article writes a row to `content_jobs`
(created by `database/migrations/2026.12.08T00.00.00.content-jobs.js`): `index` for
every published locale, `translate` for `sv` only, `deindex` on unpublish and delete.
The hooks are Document Service middleware in `src/jobs/hooks.ts`, registered in
`register()`; a draft save queues nothing. Rows are written after commit, never block
the save, and are unique per `(document_id, locale, job_type)`. Nothing consumes them
yet — see [`docs/ops/innehallsjobb.md`](../docs/ops/innehallsjobb.md) for the
consumer contract.

---

<sub>🤫 Psst! [Strapi is hiring](https://strapi.io/careers).</sub>
