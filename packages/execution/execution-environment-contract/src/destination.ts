export type DestinationKey = string & { readonly __destination: unique symbol }

/** Where a connection goes: one host and one port, in the one way they are written. This machine is `localhost`. */
export type Destination = Readonly<{ host: string; port: number; key: DestinationKey }>

const LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/u
const ADDRESS = /^\d{1,3}(?:\.\d{1,3}){3}$/u
const MAPPED = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/u
/** What a URL would read as something else than a part of its host, or decode, or drop. */
const NO_HOST = /[\s\p{Cc}%@/\\?#*]/u

const HERE = 'localhost'
const isHere = (host: string) =>
  host === HERE ||
  host === '0.0.0.0' ||
  host === '[::]' ||
  host === '[::1]' ||
  host.startsWith('127.')

function hostOf(text: string): string | undefined {
  const bracketed = /^\[([0-9a-f:.]+)\]$/iu.exec(text)
  if (bracketed === null ? /[[\]:]/u.test(text) || NO_HOST.test(text) : !text.includes(':'))
    return undefined
  let read: string
  try {
    read = new URL(`http://${text}/`).hostname
  } catch {
    return undefined
  }
  const mapped = MAPPED.exec(read)
  if (mapped !== null) {
    const [high, low] = [mapped[1]!, mapped[2]!].map(part => Number.parseInt(part, 16)) as [
      number,
      number,
    ]
    read = [high >> 8, high & 255, low >> 8, low & 255].join('.')
  }
  const host = read.replace(/\.$/u, '')
  if (isHere(host)) return HERE
  if (host.startsWith('[') || ADDRESS.test(host)) return host
  return host.length <= 253 && host.split('.').every(label => LABEL.test(label)) ? host : undefined
}

/** A host as a connection names it, an IPv6 address with or without its brackets. Undefined: not one destination. */
export function destinationAt(host: string, port: number): Destination | undefined {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return undefined
  const read = hostOf(host.includes(':') && !host.startsWith('[') ? `[${host}]` : host)
  return read === undefined
    ? undefined
    : { host: read, port, key: `${read}:${port}` as DestinationKey }
}

/** `host:port` as somebody writes it. Whoever names a destination has it read here, so two ways of writing one agree. */
export function destinationOf(text: string): Destination | undefined {
  const parts = /^(\[[^\]]*\]|[^:[\]]+):(\d{1,5})$/u.exec(text)
  return parts === null ? undefined : destinationAt(parts[1]!, Number(parts[2]))
}
