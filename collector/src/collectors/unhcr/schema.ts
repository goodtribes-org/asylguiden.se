import { z } from 'zod';

/**
 * Shape of the UNHCR population API responses we read.
 *
 * Deliberately permissive about fields we don't use (Zod objects ignore unknown
 * keys by default) and strict about the ones `transform.ts` does read — an
 * upstream rename of `applied` should fail loudly here rather than
 * silently produce an article full of zeroes.
 */
export const unhcrAsylumEntrySchema = z.object({
  year: z.number(),
  coo: z.string().optional(),
  coo_name: z.string().optional(),
  coa: z.string().optional(),
  coa_name: z.string().optional(),
  // Field names are the ones the API actually returns, verified against a live
  // response. The decision counts are prefixed `dec_`, not `decisions_` — Zod
  // strips keys it does not know, so the longer names would drop every count
  // and the totals would silently sum to zero.
  applied: z.number().nullable().optional(), // asylum-applications endpoint
  dec_recognized: z.number().nullable().optional(),
  dec_other: z.number().nullable().optional(),
  dec_rejected: z.number().nullable().optional(),
  dec_closed: z.number().nullable().optional(),
  dec_total: z.number().nullable().optional(),
});

export const unhcrAsylumSeekersResponseSchema = z.object({
  // Required, and not defaulted: a response without `items` is a format change,
  // and `?? []` would turn it into an article reporting zero asylum seekers.
  items: z.array(unhcrAsylumEntrySchema),
  meta: z
    .object({
      count: z.number().optional(),
      limit: z.number().optional(),
      offset: z.number().optional(),
    })
    .optional(),
});

export type UnhcrAsylumEntry = z.infer<typeof unhcrAsylumEntrySchema>;
export type UnhcrAsylumSeekersResponse = z.infer<typeof unhcrAsylumSeekersResponseSchema>;
