/** Bytes cross between workers as base64 text; everything else crosses as it is. */
export const packedBytes = (value: unknown): unknown => {
  if (value instanceof Uint8Array) return { base64: Buffer.from(value).toString('base64') }
  if (Array.isArray(value)) return value.map(packedBytes)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, packedBytes(each)]))
}

export const unpackedBytes = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(unpackedBytes)
  if (typeof value !== 'object' || value === null) return value
  const entries = Object.entries(value)
  const [only] = entries
  if (entries.length === 1 && only?.[0] === 'base64' && typeof only[1] === 'string')
    return new Uint8Array(Buffer.from(only[1], 'base64'))
  return Object.fromEntries(entries.map(([key, each]) => [key, unpackedBytes(each)]))
}
