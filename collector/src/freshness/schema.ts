import { z } from 'zod';

/**
 * `GET /api/review-items/sources` (#17). Validated like any upstream: if the
 * backend's shape changes, the run fails as `validation` instead of comparing
 * every page against `undefined` and flagging nothing — or everything.
 */
export const sourcesResponseSchema = z.object({
  data: z.array(
    z.object({
      url: z.string().min(1),
      hash: z.string().nullable(),
      text: z.string().nullable(),
    }),
  ),
});

export type SourcesResponse = z.infer<typeof sourcesResponseSchema>;
