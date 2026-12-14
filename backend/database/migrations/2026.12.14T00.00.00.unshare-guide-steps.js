'use strict';

/**
 * Guide steps became localized (beslutslogg 28). Make sure no step component
 * row is linked from more than one guide row before Strapi starts treating
 * each locale's steps as its own.
 *
 * What Strapi 5 does on its own, checked against Postgres 16 with seeded sv
 * and en guides: nothing moves. While `steps` was non-localized, the i18n
 * plugin already wrote a separate copy of the steps for every locale's draft
 * and published row (it syncs by copying, never by sharing). After the switch
 * every row keeps the copy it has, so each locale keeps the steps it showed —
 * for every locale but sv, that is a copy of the Swedish steps — and from then
 * on an edit in one locale no longer reaches the others.
 *
 * The one state that would lose data is a step row linked from two guide rows
 * (content written outside the document service, an import, a hand-edited
 * database). Strapi replaces a row's components on save and deletes the ones
 * it dropped, so saving sv would delete the steps en still points to — and
 * after the switch nothing copies them back. This migration gives every extra
 * link its own copy of the step (with its authority link and required
 * documents), and does the same for required documents shared between steps.
 *
 * Idempotent: once nothing is shared, a second run finds nothing to do. A
 * database without the tables (a fresh install) is left alone. Logs counts
 * only, never content.
 */

const STEP = 'guide.step';
const REQUIRED_DOCUMENT = 'guide.required-document';

const T = {
  guideLinks: 'guides_cmps',
  steps: 'components_guide_steps',
  stepLinks: 'components_guide_steps_cmps',
  stepAuthority: 'components_guide_steps_authority_lnk',
  requiredDocuments: 'components_guide_required_documents',
};

/** The table in Strapi's schema (DATABASE_SCHEMA); set once in up(). */
let schemaName;
function q(trx, table) {
  return schemaName ? trx.withSchema(schemaName).table(table) : trx(table);
}

/** Link rows (`<table>_cmps`) whose cmp_id is also linked by an earlier row. */
async function extraLinks(trx, linkTable, componentType) {
  const shared = await q(trx, linkTable)
    .select('cmp_id')
    .where({ component_type: componentType })
    .groupBy('cmp_id')
    .havingRaw('count(*) > 1');
  if (shared.length === 0) return [];

  const links = await q(trx, linkTable)
    .select('id', 'cmp_id')
    .where({ component_type: componentType })
    .whereIn(
      'cmp_id',
      shared.map((r) => r.cmp_id),
    )
    .orderBy('id');

  // The first (oldest) link keeps the original row; every later one gets a copy.
  const seen = new Set();
  return links.filter((link) => {
    if (seen.has(link.cmp_id)) return true;
    seen.add(link.cmp_id);
    return false;
  });
}

/**
 * A column value as read, ready to write back. The driver parses jsonb into
 * objects and arrays, and would write a JS array back as a Postgres array
 * literal, which jsonb rejects — so JSON goes back as text.
 */
function writable(value) {
  if (value === null || typeof value !== 'object' || value instanceof Date || Buffer.isBuffer(value)) return value;
  return JSON.stringify(value);
}

/** Insert a copy of one row (every column but `id`) and return the new id. */
async function copyRow(trx, table, id) {
  const row = await q(trx, table).where({ id }).first();
  if (!row) return null;
  const { id: _id, ...rest } = row;
  const columns = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, writable(v)]));
  const [inserted] = await q(trx, table).insert(columns).returning('id');
  return typeof inserted === 'object' ? inserted.id : inserted;
}

async function copyRequiredDocument(trx, id) {
  return copyRow(trx, T.requiredDocuments, id);
}

/** Copy a step with its authority link and its own required documents. */
async function copyStep(trx, id, hasStepLinks, hasAuthorityLinks) {
  const newId = await copyRow(trx, T.steps, id);
  if (newId === null) return null;

  if (hasAuthorityLinks) {
    const authorityLinks = await q(trx, T.stepAuthority).where({ step_id: id });
    for (const { id: _id, ...link } of authorityLinks) {
      await q(trx, T.stepAuthority).insert({ ...link, step_id: newId });
    }
  }

  if (hasStepLinks) {
    const nested = await q(trx, T.stepLinks).where({ entity_id: id }).orderBy('id');
    for (const { id: _id, ...link } of nested) {
      // A type this migration does not know keeps pointing at the same row:
      // shared, but not lost.
      const cmpId =
        link.component_type === REQUIRED_DOCUMENT ? (await copyRequiredDocument(trx, link.cmp_id)) ?? link.cmp_id : link.cmp_id;
      await q(trx, T.stepLinks).insert({ ...link, entity_id: newId, cmp_id: cmpId });
    }
  }
  return newId;
}

/** Give every extra link its own copy, in one transaction. Returns the counts. */
async function repair(knex, hasStepLinks, hasAuthorityLinks) {
  return knex.transaction(async (trx) => {
    let steps = 0;
    for (const link of await extraLinks(trx, T.guideLinks, STEP)) {
      const newId = await copyStep(trx, link.cmp_id, hasStepLinks, hasAuthorityLinks);
      if (newId === null) continue;
      await q(trx, T.guideLinks).where({ id: link.id }).update({ cmp_id: newId });
      steps += 1;
    }

    let documents = 0;
    if (hasStepLinks) {
      for (const link of await extraLinks(trx, T.stepLinks, REQUIRED_DOCUMENT)) {
        const newId = await copyRequiredDocument(trx, link.cmp_id);
        if (newId === null) continue;
        await q(trx, T.stepLinks).where({ id: link.id }).update({ cmp_id: newId });
        documents += 1;
      }
    }
    return { steps, documents };
  });
}

module.exports = {
  async up(knex, db) {
    schemaName = db && typeof db.getSchemaName === 'function' ? db.getSchemaName() : undefined;
    const has = (table) => (schemaName ? knex.schema.withSchema(schemaName) : knex.schema).hasTable(table);

    if (!(await has(T.guideLinks)) || !(await has(T.steps))) return;
    const hasStepLinks = (await has(T.stepLinks)) && (await has(T.requiredDocuments));
    const hasAuthorityLinks = await has(T.stepAuthority);

    // Counts and an error code only, never content. Strapi's logger is not
    // available to migrations. A failure rolls the transaction back and is
    // logged, not thrown: a backend that does not boot is worse than a shared
    // row (README "Seeding and data migrations"), and beslutslogg 28 has the
    // query that finds a shared row by hand.
    try {
      const { steps, documents } = await repair(knex, hasStepLinks, hasAuthorityLinks);
      if (steps > 0 || documents > 0) {
        console.log(`[migration] unshare-guide-steps: copied ${steps} shared step(s), ${documents} shared required document(s)`);
      }
    } catch (err) {
      console.error(`[migration] unshare-guide-steps failed, nothing changed: ${(err && err.code) || 'error'}`);
    }
  },
};
