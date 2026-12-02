import { z } from "zod";
import { routing } from "@/i18n/routing";

/**
 * What a community tip submission may contain (#35). Shared by the form and
 * the API route, so the browser's validation and the server's are the same
 * rules — the server's is the one that counts.
 *
 * Limits match the Strapi schema (`body.maxLength`) and controller.
 */
export const TIP_BODY_MIN = 10;
export const TIP_BODY_MAX = 2000;

export const tipSubmissionSchema = z.object({
  body: z.string().trim().min(TIP_BODY_MIN).max(TIP_BODY_MAX),
  locale: z.enum(routing.locales),
  guideDocumentId: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
  /** A step `key` (#7), or null for the guide as a whole. */
  stepKey: z.string().min(1).max(100).nullable(),
  /**
   * Honeypot. Hidden from people and assistive tech; a bot that fills every
   * field fills this one too.
   */
  website: z.string().max(200).optional(),
});

export type TipSubmission = z.infer<typeof tipSubmissionSchema>;
