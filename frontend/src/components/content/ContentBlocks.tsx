"use client";

import { BlocksRenderer } from "@strapi/blocks-react-renderer";
import { useTranslations } from "next-intl";
import type { BlockNode } from "@/types";
import { CONCEPT_MARK_PREFIX, type ConceptTip } from "@/lib/concept-linking";
import { ConceptTooltip } from "./ConceptTooltip";

/**
 * Strapi blocks, with the concept marks added by ConceptLinker rendered as
 * ConceptTooltip (#32). Everything else renders exactly as BlocksRenderer does.
 *
 * A client component because BlocksRenderer is one, and the block overrides
 * are functions — which cannot be passed across from a server component. Only
 * the concepts actually marked on the page (`concepts`) are sent along.
 */
export function ContentBlocks({
  content,
  concepts = {},
}: {
  content: BlockNode[];
  concepts?: Record<string, ConceptTip>;
}) {
  const t = useTranslations("concept");

  return (
    <BlocksRenderer
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      content={content as any}
      blocks={{
        link: ({ url, children }) => {
          if (url.startsWith(CONCEPT_MARK_PREFIX)) {
            const tip = concepts[url.slice(CONCEPT_MARK_PREFIX.length)];
            // An unknown mark renders as plain text, never as a link to nowhere.
            if (!tip) return <>{children}</>;
            return (
              <ConceptTooltip tip={tip} readMoreLabel={t("readMore", { term: tip.term })}>
                {children}
              </ConceptTooltip>
            );
          }
          return <a href={url}>{children}</a>;
        },
      }}
    />
  );
}
