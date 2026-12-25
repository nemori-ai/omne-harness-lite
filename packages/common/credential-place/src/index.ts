import type { Field } from '@omne-harness/shape'

/** Where in a request a service reads a secret: a header, or a parameter of the address. */
export type CredentialPlace = Readonly<{ header: string }> | Readonly<{ query: string }>
/** A place, and how the secret is written there: its one `{}` is where the secret goes. */
export type CredentialPlacement = CredentialPlace & Readonly<{ format: string }>

/** What is wrong with a placement: an unknown field, neither or both of header and query, or a field that does not fit. */
export type PlacementFault =
  | Readonly<{ code: 'unknown-field'; field: string }>
  | Readonly<{ code: 'not-one-place' }>
  | Readonly<{ code: 'not-a-header'; field: 'header' }>
  | Readonly<{ code: 'reserved-header'; field: 'header'; header: string }>
  | Readonly<{ code: 'not-a-parameter'; field: 'query' }>
  | Readonly<{ code: 'not-one-slot'; field: 'format' }>
export type PlacementRead =
  | Readonly<{ kind: 'read'; placement: CredentialPlacement }>
  | Readonly<{ kind: 'refused'; fault: PlacementFault }>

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

function headerFault(header: unknown): PlacementFault | undefined {
  if (typeof header !== 'string' || !HEADER.test(header.toLowerCase()))
    return { code: 'not-a-header', field: 'header' }
  const lower = header.toLowerCase()
  return HOST_HEADERS.includes(lower) || lower.startsWith('proxy-')
    ? { code: 'reserved-header', field: 'header', header: lower }
    : undefined
}

function placeFault({
  header,
  query,
}: Readonly<Record<string, unknown>>): PlacementFault | undefined {
  if ((header === undefined) === (query === undefined)) return { code: 'not-one-place' }
  if (query === undefined) return headerFault(header)
  return typeof query === 'string' && PARAMETER.test(query)
    ? undefined
    : { code: 'not-a-parameter', field: 'query' }
}

export function readPlacement(value: Readonly<Record<string, unknown>>): PlacementRead {
  const field = Object.keys(value).find(key => !Object.hasOwn(placementFields, key))
  if (field !== undefined) return { kind: 'refused', fault: { code: 'unknown-field', field } }
  const fault = placeFault(value)
  if (fault !== undefined) return { kind: 'refused', fault }
  const { header, query, format } = value
  if (typeof format !== 'string' || format.split('{}').length !== 2)
    return { kind: 'refused', fault: { code: 'not-one-slot', field: 'format' } }
  const place = query === undefined ? { header: header as string } : { query: query as string }
  return { kind: 'read', placement: { ...place, format } }
}

/** The fault in words, to follow the path of what was read: `.header is not …`, ` does not say …`. */
export function placementFaultText(fault: PlacementFault): string {
  switch (fault.code) {
    case 'unknown-field':
      return `.${fault.field} is not a field of a credential`
    case 'not-one-place':
      return ' does not say one of header and query'
    case 'not-a-header':
      return '.header is not the name of a request header'
    case 'reserved-header':
      return `.header names ${fault.header}, a header the host keeps for itself`
    case 'not-a-parameter':
      return '.query is not the name of a parameter of an address'
    case 'not-one-slot':
      return '.format does not have one {} where the value goes'
  }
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
