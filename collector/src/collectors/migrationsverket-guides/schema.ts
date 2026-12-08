import { z } from 'zod';

/**
 * Zod schemas for the guide collector (#14, validation as in #3).
 *
 * Two checks, both before anything is written: the scraper's output, and the
 * payload sent to Strapi. Strict on purpose — a guide with fewer than two
 * steps, or a step without text, is a changed page, not a short guide.
 */

const text = z.string().trim().min(1);

export const scrapedBodyPartSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text }),
  z.object({ kind: z.literal('list'), items: z.array(text).min(1) }),
]);

export const scrapedLinkSchema = z.object({
  label: text,
  url: z.string().url(),
});

export const scrapedStepSchema = z.object({
  title: z.string().trim().min(3),
  /** Paragraphs, sub-headings and lists, in page order. */
  body: z.array(scrapedBodyPartSchema).min(1),
  links: z.array(scrapedLinkSchema),
  documents: z.array(z.object({ label: text })),
});

export const scrapedGuideSchema = z.object({
  title: z.string().trim().min(3),
  sourceUrl: z.string().url(),
  steps: z.array(scrapedStepSchema).min(2),
});

export type ScrapedBodyPart = z.infer<typeof scrapedBodyPartSchema>;
export type ScrapedLink = z.infer<typeof scrapedLinkSchema>;
export type ScrapedStep = z.infer<typeof scrapedStepSchema>;
export type ScrapedGuide = z.infer<typeof scrapedGuideSchema>;

const documentId = z.string().min(1);

const blockSchema = z.object({ type: z.string() }).passthrough();

export const guideStepPayloadSchema = z.object({
  key: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title: z.string().min(3),
  description: z.array(blockSchema).min(1),
  authority: documentId.optional(),
  actionUrl: z.string().url().optional(),
  requiredDocuments: z.array(z.object({ label: text })),
  prerequisiteSteps: z.array(z.string()),
});

export const guidePayloadSchema = z
  .object({
    title: z.string().min(3),
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    summary: z.string().min(1).max(300),
    country: documentId,
    category: documentId.optional(),
    machineTranslated: z.literal(false),
    steps: z.array(guideStepPayloadSchema).min(2),
    provenance: z
      .object({
        // The only status this collector may write. Never `verified`, never
        // lastVerifiedAt/verifiedBy — those mean a human checked it.
        verificationStatus: z.literal('machine-draft'),
        sourceUrl: z.string().url(),
        sourceAuthority: documentId.optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((guide, ctx) => {
    const keys = guide.steps.map((s) => s.key);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'step keys must be unique', path: ['steps'] });
    }
  });
