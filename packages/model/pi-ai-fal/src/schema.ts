/** The day the public schemas of the fal.ai models were read for these records. */
export const FAL_READ = '2026-12-24'
/** Where the public schema of a fal.ai model is, without a key. */
export const falSchema = (model: string): string =>
  `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=${encodeURIComponent(model)}`
