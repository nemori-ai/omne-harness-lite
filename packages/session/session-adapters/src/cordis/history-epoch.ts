import { decodeEpochId, type EpochId } from '@omne-harness/request-context-contract'

export function contextEpochOf(text: string): EpochId | undefined {
  let escaped = ''
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    escaped +=
      code <= 0x20 || code === 0x7f || character === '%'
        ? `%${code.toString(16).padStart(2, '0')}`
        : character
  }
  const decoded = decodeEpochId(escaped)
  return 'ok' in decoded ? decoded.ok : undefined
}

/** The entry an epoch begins with, as its session stores it or as others are told it; 0 for the one a log begins with. */
export function epochBegins(epoch: string): bigint {
  const [, entry = '0'] = /(?:^|\/)epoch:(\d+)$/u.exec(epoch) ?? []
  return BigInt(entry)
}

export function sessionEpochOf(epoch: string): string {
  return epoch.replace(/%([0-9a-f]{2})/gu, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  )
}
