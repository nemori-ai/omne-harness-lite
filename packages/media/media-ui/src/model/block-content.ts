import type { Reference } from './upload.ts'

const REFERENCE_FIELDS = ['storage', 'key', 'mediaType', 'bytes', 'digest'] as const

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function referenceFrom(value: unknown): Reference | null {
  if (!isRecord(value)) return null
  const fields = REFERENCE_FIELDS.map(name => value[name])
  if (!fields.every(field => typeof field === 'string')) return null
  const [storage, key, mediaType, bytes, digest] = fields as string[]
  return { storage, key, mediaType, bytes, digest } as Reference
}

/** What a block of a message names: the reference of its content, or null when it names none. */
export const referenceOf = (content: unknown): Reference | null =>
  isRecord(content) ? referenceFrom(content['ref']) : null

/** The name the block itself carries. A file a person attached carries none. */
export const nameIn = (content: unknown): string | undefined =>
  isRecord(content) && typeof content['name'] === 'string' ? content['name'] : undefined
