import type { Core } from '@strapi/strapi';
import {
  SEARCHABLE_CONTENT_TYPES,
  SEARCH_INDEX,
  SEARCH_SETTINGS,
} from '../src/search/documents';

/**
 * One plugin entry per searchable content type, all writing into the shared
 * SEARCH_INDEX with identical settings (#20). The settings must be identical:
 * the plugin applies the settings of whichever type it indexes last to the
 * whole index.
 *
 * The plugin prefixes every document id with the model name
 * (`_meilisearch_id: "article-12"`), so row ids of different types sharing the
 * index never overwrite each other.
 *
 * What the types are and how each becomes a search document lives in
 * src/search/documents.ts; indexing on boot and `npm run search:reindex` live
 * in src/search/sync.ts. Guide *steps* are not plugin documents — see there.
 *
 * The plugin indexes whole types; it does NOT keep them in sync on writes. Its
 * lifecycle hooks fail on unpublish in Strapi 5 and are switched off for these
 * types (src/extensions/meilisearch); sync.ts syncs every write instead (#78).
 */
function searchPluginContentTypes() {
  return Object.fromEntries(
    Object.entries(SEARCHABLE_CONTENT_TYPES).map(([modelName, type]) => [
      modelName,
      {
        indexName: SEARCH_INDEX,
        entriesQuery: {
          // Without an explicit locale the plugin fetches only the default one
          // and every translation silently misses the index.
          locale: '*',
          // An unpopulated relation reaches transformEntry as undefined.
          populate: type.populate,
        },
        // Must keep `id` = the entry's id: the plugin derives the document id
        // from it, and the boot reconcile in sync.ts compares it with the
        // published rows to find documents of unpublished entries.
        transformEntry({ entry }) {
          return type.transform(entry);
        },
        settings: SEARCH_SETTINGS,
      },
    ]),
  );
}

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Plugin => ({
  meilisearch: {
    config: {
      host: env('MEILI_HOST', 'http://localhost:7700'),
      apiKey: env('MEILI_MASTER_KEY'),
      ...searchPluginContentTypes(),
    },
  },
  i18n: {
    enabled: true,
  },
});

export default config;
