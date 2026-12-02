import { SEARCHABLE_CONTENT_TYPES } from '../../search/documents';

const OWN_SYNC = new Set(Object.values(SEARCHABLE_CONTENT_TYPES).map((type) => type.uid));

/**
 * strapi-plugin-meilisearch (0.13.x) keeps an index in sync through database
 * lifecycle hooks. In Strapi 5 those hooks fire inside the document service's
 * transaction, and the delete hook does not await its Meilisearch call: by the
 * time it reads the plugin's credentials the transaction has committed, the read
 * fails with "Transaction query already complete" and an UNPUBLISHED entry stays
 * searchable (#78).
 *
 * For the content types in SEARCHABLE_CONTENT_TYPES, src/search/sync.ts does
 * the live sync instead, after the transaction commits. This stops the plugin
 * from subscribing its own hooks for them, so there is exactly one writer. The
 * type is still recorded as "listened", so the plugin's admin page reads the
 * same as before. Indexing a whole type (boot, `npm run search:reindex`, the
 * admin page) still goes through the plugin.
 */
export default (plugin: any) => {
  const lifecycle = plugin.services.lifecycle;

  plugin.services.lifecycle = ({ strapi }: { strapi: any }) => {
    const service = lifecycle({ strapi });
    return {
      ...service,
      async subscribeContentType({ contentType }: { contentType: string }) {
        const uid = strapi
          .plugin('meilisearch')
          .service('contentType')
          .getContentTypeUid({ contentType });
        if (!OWN_SYNC.has(uid)) return service.subscribeContentType({ contentType });
        return strapi
          .plugin('meilisearch')
          .service('store')
          .addListenedContentType({ contentType: uid });
      },
    };
  };

  return plugin;
};
