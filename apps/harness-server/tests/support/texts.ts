/** Every text block inside a payload, in the order they stand. */
export function textsOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(textsOf)
  if (typeof value !== 'object' || value === null) return []
  const record = value as Record<string, unknown>
  if (record['kind'] === 'text' && typeof record['text'] === 'string') return [record['text']]
  return Object.values(record).flatMap(textsOf)
}

/** The text blocks of a payload the model reads: one kept only for the person is left out. */
export function modelTextsOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(modelTextsOf)
  if (typeof value !== 'object' || value === null) return []
  const record = value as Record<string, unknown>
  const visibility = record['visibility'] as { toModel?: unknown } | null | undefined
  if (visibility?.toModel === false) return []
  if (record['kind'] === 'text') return textsOf(record)
  return Object.values(record).flatMap(modelTextsOf)
}
