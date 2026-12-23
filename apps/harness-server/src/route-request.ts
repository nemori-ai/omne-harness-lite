import type { UnitPause } from './unit-interruptions.ts'
import {
  encodeTenantText,
  readTenantText,
  type ProtocolContract,
  type TenantId,
} from '@omne-harness/public-contract'

/** What a mounted operation says about its calls: the body field that names their unit, and whether they change it. */
export type RouteDeclaration = Readonly<{
  address: string
  field: string
  tenantField?: string
  commits: boolean
}>

const NAME = /^[A-Za-z][A-Za-z0-9-]*$/
const MAJOR = /^v([1-9][0-9]*)$/

export function addressOf(path: string): string | undefined {
  const segments = (path.split('?')[0] ?? '').split('/')
  if (segments[0] !== '' || segments[1] !== 'api') return undefined
  const [protocol = '', version = '', name = '', ...more] = segments.slice(2)
  if (more.length > 0 || !NAME.test(protocol) || !MAJOR.test(version) || !NAME.test(name))
    return undefined
  return `${protocol}/${version}/${name}`
}

/** The unit a call belongs to: the route field of its body, under the tenant the body names, else the acting tenant. */
export function routeKeyOf(
  declaration: RouteDeclaration,
  headers: Readonly<Record<string, string | string[] | undefined>>,
  body: Buffer,
): string | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(body.toString('utf8'))
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const value: unknown = Reflect.get(parsed, declaration.field)
  if (typeof value !== 'string' || value === '') return undefined
  const field = declaration.tenantField
  const named: unknown = field === undefined ? undefined : Reflect.get(parsed, field)
  const tenant = tenantJsonText(named) ?? tenantJsonText(headers['omne-acting-tenant'])
  return `${tenant ?? ''}/${value}`
}

/** The tenant text a request names, read the way storage reads it: the body's is JSON, the header's a text. */
function tenantJsonText(value: unknown): string | undefined {
  let text: string
  if (typeof value === 'string') text = value
  else if (typeof value === 'object' && value !== null) {
    try {
      text = JSON.stringify(value)
    } catch {
      return undefined
    }
  } else return undefined
  const read = readTenantText(text)
  return read === undefined ? undefined : encodeTenantText(read)
}

type Headers = Readonly<Record<string, string | string[] | undefined>>

export const OWNER_GONE_HEADER = 'x-omne-unit-owner-gone'
export const UNIT_PAUSED_HEADER = 'x-omne-unit-paused'
export const LAB_SLOT_HEADER = 'x-omne-lab-slot'

function jsonOf(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    return undefined
  }
}

const fieldOf = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null ? Reflect.get(body, name) : undefined

export function tenantCallOf(
  route: Readonly<{ unit: unknown; starts: boolean }>,
  headers: Headers,
  body: unknown,
): string | undefined {
  if (route.unit !== undefined || route.starts) return undefined
  const named = Buffer.isBuffer(body)
    ? tenantJsonText(fieldOf(jsonOf(body), 'tenant'))
    : tenantText(fieldOf(body, 'tenant'))
  return named ?? tenantJsonText(headers['omne-acting-tenant'])
}

export function unitOf(
  declaration: RouteDeclaration,
  headers: Readonly<Record<string, string | string[] | undefined>>,
  body: unknown,
): Readonly<{ tenant: string; session: string }> | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const session: unknown = Reflect.get(body, declaration.field)
  if (typeof session !== 'string' || session === '') return undefined
  const field = declaration.tenantField
  const named: unknown = field === undefined ? undefined : Reflect.get(body, field)
  const tenant = tenantText(named) ?? tenantText(headers['omne-acting-tenant'])
  return tenant === undefined ? undefined : { tenant, session }
}

/** The unit a route key names: the inverse of `routeKeyOf`, for a unit the daemon hands over by its key. */
export function unitNamed(key: unknown): Readonly<{ tenant: string; session: string }> | undefined {
  if (typeof key !== 'string') return undefined
  const at = key.lastIndexOf('/')
  const tenant = at <= 0 ? undefined : tenantText(key.slice(0, at))
  const session = key.slice(at + 1)
  return tenant === undefined || session === '' ? undefined : { tenant, session }
}

function tenantText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const read = readTenantText(value)
    return read === undefined ? undefined : encodeTenantText(read)
  }
  if (typeof value !== 'object' || value === null) return undefined
  try {
    return encodeTenantText(value as TenantId)
  } catch {
    return undefined
  }
}

const STRING_LEAF = new Set(['string', 'text', 'tenant', 'session', 'any-text'])

function namesText(rule: unknown): boolean {
  if (typeof rule !== 'object' || rule === null) return false
  const kind: unknown = Reflect.get(rule, 'kind')
  return typeof kind === 'string' && (STRING_LEAF.has(kind) || kind.startsWith('text'))
}

const fieldNamesText = (fields: object, name: string): boolean => {
  const field: unknown = Reflect.get(fields, name)
  return typeof field === 'object' && field !== null && namesText(Reflect.get(field, 'rule'))
}

/** Every variant of a body has to name the session; one that does not could arrive without it. */
function routeOfVariants(rules: unknown): ReturnType<typeof routeOf> {
  if (!Array.isArray(rules)) return undefined
  const found = rules.map(variant => routeOf(variant))
  return found.every(each => each !== undefined) ? found[0] : undefined
}

function routeOf(rule: unknown): Readonly<{ field: string; tenantField?: string }> | undefined {
  if (typeof rule !== 'object' || rule === null) return undefined
  const kind: unknown = Reflect.get(rule, 'kind')
  if (kind === 'one-of') return routeOfVariants(Reflect.get(rule, 'rules'))
  const fields: unknown = kind === 'object' ? Reflect.get(rule, 'fields') : undefined
  if (typeof fields !== 'object' || fields === null) return undefined
  if (!fieldNamesText(fields, 'session')) return undefined
  return fieldNamesText(fields, 'tenant')
    ? { field: 'session', tenantField: 'tenant' }
    : { field: 'session' }
}

export function startsOf(contract: ProtocolContract): readonly string[] {
  const base = `${contract.name}/v${String(contract.major)}`
  return Object.entries(contract.operations).flatMap(([name, operation]) => {
    const said = operation as {
      effect?: unknown
      body?: { rule: unknown }
      outcomes?: Readonly<Record<string, unknown>>
    }
    if (said.effect !== 'commit' || routeOf(said.body?.rule) !== undefined) return []
    const succeeded: unknown = said.outcomes?.['succeeded']
    const rule: unknown =
      typeof succeeded === 'object' && succeeded !== null
        ? Reflect.get(succeeded, 'rule')
        : undefined
    return routeOf(rule) === undefined ? [] : [`${base}/${name}`]
  })
}

/** The declarations one mounted protocol gives: a body or open that names a session is routed by it, an observation under its own name as an operation is. */
export function routesOf(contract: ProtocolContract): readonly RouteDeclaration[] {
  const base = `${contract.name}/v${String(contract.major)}`
  const operations = Object.entries(contract.operations).map(([name, operation]) => {
    const said = operation as { effect?: unknown; body?: { rule: unknown } }
    return { name, rule: said.body?.rule, commits: said.effect === 'commit' }
  })
  const observations = Object.entries(contract.observations ?? {}).map(([name, observation]) => ({
    name,
    rule: (observation as { open?: { rule: unknown } }).open?.rule,
    commits: false,
  }))
  return [...operations, ...observations].flatMap(({ name, rule, commits }) => {
    const route = routeOf(rule)
    return route === undefined ? [] : [{ address: `${base}/${name}`, ...route, commits }]
  })
}

export function pauseNamed(value: unknown): UnitPause | undefined {
  const interruptions: unknown = Reflect.get(Object(value), 'interruptions')
  const traced: unknown = Reflect.get(Object(value), 'traced')
  if (
    typeof interruptions !== 'number' ||
    !Number.isSafeInteger(interruptions) ||
    interruptions < 1
  )
    return undefined
  if (traced !== null && typeof traced !== 'string') return undefined
  return { interruptions, traced }
}

export const pauseHeaderOf = (pause: UnitPause): string =>
  Buffer.from(JSON.stringify(pause)).toString('base64url')

export function pauseOfHeader(value: string | string[] | undefined): UnitPause | undefined {
  if (typeof value !== 'string') return undefined
  try {
    return pauseNamed(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
  } catch {
    return undefined
  }
}
