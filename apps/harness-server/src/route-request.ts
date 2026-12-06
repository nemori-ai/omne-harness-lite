import {
  encodeTenantText,
  readTenantText,
  type ProtocolContract,
  type TenantId,
} from '@omne-harness/public-contract'

/** What a mounted operation says about the unit its calls belong to: a top-level body field. */
export type RouteDeclaration = Readonly<{ address: string; field: string; tenantField?: string }>

const NAME = /^[A-Za-z][A-Za-z0-9-]*$/
const MAJOR = /^v([1-9][0-9]*)$/

/** `<protocol>/v<major>/<name>` of a request path, or nothing when the path names no address. */
export function addressOf(path: string): string | undefined {
  const segments = (path.split('?')[0] ?? '').split('/')
  if (segments[0] !== '' || segments[1] !== 'api') return undefined
  const [protocol, version, ...rest] = segments.slice(2)
  if (protocol === undefined || !NAME.test(protocol)) return undefined
  if (version === undefined || !MAJOR.test(version)) return undefined
  if (rest.length < 1 || rest.length > 2 || rest.includes('')) return undefined
  if (!rest.every(part => NAME.test(part))) return undefined
  return `${protocol}/${version}/${rest.join('/')}`
}

/** The unit a call belongs to: the route field of its body, under the tenant it acts for. */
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
  const given = headers['omne-acting-tenant']
  const tenant = typeof given === 'string' ? given.trim().toLowerCase() : ''
  return `${tenant}/${value}`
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

/** The top-level body field that names the session, when the rule of a body or an open has one, string-typed. */
function routeOf(rule: unknown): Readonly<{ field: string; tenantField?: string }> | undefined {
  if (typeof rule !== 'object' || rule === null) return undefined
  // Every variant of a body has to name the session; one that does not could arrive without it.
  if (Reflect.get(rule, 'kind') === 'one-of') {
    const rules: unknown = Reflect.get(rule, 'rules')
    if (!Array.isArray(rules)) return undefined
    const found = rules.map(variant => routeOf(variant))
    return found.every(each => each !== undefined) ? found[0] : undefined
  }
  if (Reflect.get(rule, 'kind') !== 'object') return undefined
  const fields: unknown = Reflect.get(rule, 'fields')
  if (typeof fields !== 'object' || fields === null) return undefined
  const session: unknown = Reflect.get(fields, 'session')
  if (typeof session !== 'object' || session === null) return undefined
  if (!namesText(Reflect.get(session, 'rule'))) return undefined
  const tenant: unknown = Reflect.get(fields, 'tenant')
  const hasTenant =
    typeof tenant === 'object' && tenant !== null && namesText(Reflect.get(tenant, 'rule'))
  return hasTenant ? { field: 'session', tenantField: 'tenant' } : { field: 'session' }
}

/** The declarations one mounted protocol gives: a body or open that names a session is routed by it. */
export function routesOf(contract: ProtocolContract): readonly RouteDeclaration[] {
  const base = `${contract.name}/v${String(contract.major)}`
  const routes: RouteDeclaration[] = []
  for (const [name, operation] of Object.entries(contract.operations)) {
    const route = routeOf((operation as { body?: { rule: unknown } }).body?.rule)
    if (route !== undefined) routes.push({ address: `${base}/${name}`, ...route })
  }
  for (const [name, observation] of Object.entries(contract.observations ?? {})) {
    const route = routeOf((observation as { open?: { rule: unknown } }).open?.rule)
    if (route !== undefined) routes.push({ address: `${base}/observe/${name}`, ...route })
  }
  return routes
}
