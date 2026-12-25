import type { Field } from '@omne-harness/shape'

/** Where in a request a service reads a secret: a header, or a parameter of the address. */
export type CredentialPlace = Readonly<{ header: string }> | Readonly<{ query: string }>
/** A place, and how the secret is written there: its one `{}` is where the secret goes. */
export type CredentialPlacement = CredentialPlace & Readonly<{ format: string }>

/** `fault` is written to follow the path of what was read: `.header is not …`, ` does not say …`. */
export type PlacementRead =
  | Readonly<{ kind: 'read'; placement: CredentialPlacement }>
  | Readonly<{ kind: 'refused'; fault: string }>

export const BEARER: CredentialPlacement = Object.freeze({
  header: 'authorization',
  format: 'Bearer {}',
})

export const placementFields: Readonly<Record<'header' | 'query' | 'format', Field>> =
  Object.freeze({
    header: Object.freeze({
      shape: Object.freeze({ kind: 'text' }),
      optional: true,
      says: 'this or query: the request header the value goes in',
    }),
    query: Object.freeze({
      shape: Object.freeze({ kind: 'text' }),
      optional: true,
      says: 'this or header: the parameter of the address the value goes in',
    }),
    format: Object.freeze({
      shape: Object.freeze({ kind: 'text' }),
      says: 'how the value is written there, with one {} where the secret goes, such as Bearer {}',
    }),
  })

const HEADER = /^[!#$%&'*+.^_`|~0-9a-z-]+$/u
const PARAMETER = /^[A-Za-z0-9._~-]+$/u
const HOST_HEADERS: readonly string[] = [
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'cookie',
]

function headerFault(header: unknown): string | undefined {
  if (typeof header !== 'string' || !HEADER.test(header.toLowerCase()))
    return 'is not the name of a request header'
  const lower = header.toLowerCase()
  return HOST_HEADERS.includes(lower) || lower.startsWith('proxy-')
    ? `names ${lower}, a header the host keeps for itself`
    : undefined
}

function placeFault({ header, query }: Readonly<Record<string, unknown>>): string | undefined {
  if ((header === undefined) === (query === undefined))
    return ' does not say one of header and query'
  if (query === undefined) {
    const fault = headerFault(header)
    return fault === undefined ? undefined : `.header ${fault}`
  }
  return typeof query === 'string' && PARAMETER.test(query)
    ? undefined
    : '.query is not the name of a parameter of an address'
}

export function readPlacement(value: Readonly<Record<string, unknown>>): PlacementRead {
  const fault = placeFault(value)
  if (fault !== undefined) return { kind: 'refused', fault }
  const { header, query, format } = value
  if (typeof format !== 'string' || format.split('{}').length !== 2)
    return { kind: 'refused', fault: '.format does not have one {} where the value goes' }
  const place = query === undefined ? { header: header as string } : { query: query as string }
  return { kind: 'read', placement: { ...place, format } }
}

export const placedValue = (format: string, secret: string): string =>
  format.replace('{}', () => secret)

const nameOf = (part: string): string | undefined => new URLSearchParams(part).keys().next().value

/** An address, whole or from its path on and without a fragment, with this parameter; one it had of that name is replaced. */
export function withParameter(address: string, name: string, value: string): string {
  const at = address.indexOf('?')
  const written = at < 0 ? [] : address.slice(at + 1).split('&')
  const kept = written.filter(part => part !== '' && nameOf(part) !== name)
  const query = [...kept, `${name}=${encodeURIComponent(value)}`].join('&')
  return `${at < 0 ? address : address.slice(0, at)}?${query}`
}
