export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | Readonly<{ [key: string]: JsonValue }>

export const MANIFEST_FILE = 'plugin.json'
export const MANIFEST_SCHEMA = 1

/** Where a member goes: one item on one point, under one key. */
export type MemberPlace = Readonly<{
  point: string
  key: string
  id?: string
  rank?: number
  title?: string
  optional?: true
}>
export type DataMember = MemberPlace & Readonly<{ data: JsonValue }>
export type DirectoryMember = MemberPlace & Readonly<{ directory: string }>
export type ModuleMember = MemberPlace & Readonly<{ module: string; export: string }>
export type Member = DataMember | DirectoryMember | ModuleMember

export type SideName = 'client' | 'server'
/** What a plugin says it is. One that says nothing is a plain plugin. */
export type PluginKind = 'skin'
export type CredentialPlace = Readonly<{ header: string }> | Readonly<{ query: string }>
export type OutboundCredential = Readonly<{ name: string; title: string; format: string }> &
  CredentialPlace
export type Outbound = Readonly<{
  hosts: readonly string[]
  credentials?: readonly OutboundCredential[]
}>
export type OAuthClientDeclaration = Readonly<{ issuer: string; title: string }>
export type Side = Readonly<{
  needs?: readonly string[]
  members: readonly Member[]
  outbound?: Outbound
  oauth?: Readonly<{ clients: readonly OAuthClientDeclaration[] }>
}>

export type OperatorRow = Readonly<{
  id: string
  title: string
  directory: string
  requires: readonly string[]
}>

/** What a plugin puts where, as data: nothing of it has to run to know what it puts. */
export type PluginManifest = Readonly<{
  schema: typeof MANIFEST_SCHEMA
  name: string
  summary: string
  kind?: PluginKind
  client?: Side
  server?: Side
  operator?: Readonly<{ rows: readonly OperatorRow[] }>
}>

export type ManifestRead =
  /** `unread` names the top-level fields the manifest wrote that a manifest does not have, in order. */
  | Readonly<{ kind: 'read'; manifest: PluginManifest; unread: readonly string[] }>
  | Readonly<{ kind: 'refused'; reason: string }>

type Fields = Readonly<Record<string, unknown>>

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const NAME = /^[a-z][a-z0-9-]{0,63}$/u
const SEGMENT = /^[A-Za-z0-9._-]+$/u
const WAYS = ['data', 'directory', 'module'] as const
const KINDS: readonly PluginKind[] = ['skin']
const READ: readonly string[] = [
  'schema',
  'name',
  'summary',
  'kind',
  'client',
  'server',
  'operator',
]

/** A path that stays inside the package: its segments are plain names, none of them a step up or in place. */
export function insidePackage(path: string): boolean {
  const segments = path.split('/')
  return segments.every(each => SEGMENT.test(each) && each !== '.' && each !== '..')
}

export function memberKind(member: Member): (typeof WAYS)[number] {
  if ('module' in member) return 'module'
  return 'directory' in member ? 'directory' : 'data'
}

const OPTIONAL_FOR = 'optional is for a point another plugin declares'

/** The host of a point: its name before the first dot. */
export const hostOf = (point: string): string => point.split('.')[0] ?? point

/** Why a member of the plugin `name` may not be optional where it is; undefined when it may, or when it is not optional. */
export function optionalFault(
  name: string,
  member: Member,
  side: SideName,
  at: string,
  official?: (host: string) => boolean,
): string | undefined {
  if (member.optional !== true) return undefined
  const where = `${at} (${member.point}, ${member.key}): ${OPTIONAL_FOR}`
  if (side === 'client') return `${where}; no plugin declares a point on the client`
  const host = hostOf(member.point)
  if (host === name) return `${where}; ${member.point} is this plugin's own`
  if (official?.(host) === true) return `${where}; ${member.point} is a point of the application`
  return undefined
}

class Refused extends Error {}

function placeOf(fields: Fields, at: string): MemberPlace {
  const { point, key, id, rank, title, optional } = fields
  if (typeof point !== 'string' || point.trim() === '') throw new Refused(`${at} names no point`)
  if (typeof key !== 'string') throw new Refused(`${at} has no key`)
  if (id !== undefined && typeof id !== 'string')
    throw new Refused(`${at} has an id that is not text`)
  if (rank !== undefined && (typeof rank !== 'number' || !Number.isFinite(rank)))
    throw new Refused(`${at} has a rank that is not a number`)
  if (title !== undefined && (typeof title !== 'string' || title.trim() === ''))
    throw new Refused(`${at} has a title that is not text`)
  if (optional !== undefined && optional !== true)
    throw new Refused(`${at} has an optional that is not true`)
  return {
    point,
    key,
    ...(id !== undefined && { id }),
    ...(rank !== undefined && { rank }),
    ...(title !== undefined && { title }),
    ...(optional === true && { optional: true as const }),
  }
}

function pathOf(value: unknown, at: string): string {
  if (typeof value !== 'string' || !insidePackage(value))
    throw new Refused(`${at}: ${String(value)} is not a path inside the package`)
  return value
}

function memberOf(value: unknown, at: string): Member {
  if (!isFields(value)) throw new Refused(`${at} is not an object`)
  const place = placeOf(value, at)
  const written = WAYS.filter(way => way in value)
  if (written.length === 0) throw new Refused(`${at} writes none of data, directory and module`)
  if (written.length > 1)
    throw new Refused(`${at} writes ${written.join(' and ')}; a member writes one`)
  if ('data' in value) return { ...place, data: value['data'] as JsonValue }
  if ('directory' in value) return { ...place, directory: pathOf(value['directory'], at) }
  const module = pathOf(value['module'], at)
  if (!module.endsWith('.js')) throw new Refused(`${at}: the module ${module} is not a .js file`)
  const named = value['export']
  if (typeof named !== 'string' || named === '')
    throw new Refused(`${at} writes a module without the name of its export`)
  return { ...place, module, export: named }
}

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const HOST = new RegExp(`^(${LABEL}(?:\\.${LABEL})*)(?::([0-9]{1,5}))?$`, 'u')
const IPV4 = /^[0-9]+(?:\.[0-9]+){3}$/u
const SETTING_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,255}$/u
const HEADER = /^[!#$%&'*+.^_`|~0-9a-z-]+$/u
const HOP_HEADERS = [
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

const PARAMETER = /^[A-Za-z0-9._~-]+$/u

function isHost(value: unknown): value is string {
  const matched = typeof value === 'string' ? HOST.exec(value) : null
  if (matched === null) return false
  const [, name = '', port] = matched
  const inPort = port === undefined || (Number(port) >= 1 && Number(port) <= 65_535)
  const octets = IPV4.test(name) ? name.split('.').map(Number) : []
  return inPort && octets.every(octet => octet <= 255)
}

function headerFault(header: unknown): string | null {
  if (typeof header !== 'string' || !HEADER.test(header.toLowerCase()))
    return 'is not the name of a request header'
  const lower = header.toLowerCase()
  if (HOP_HEADERS.includes(lower) || lower.startsWith('proxy-'))
    return `names ${lower}, a header the host keeps for itself`
  return null
}

function credentialPlaceOf({ header, query }: Fields, at: string): CredentialPlace {
  if ((header === undefined) === (query === undefined))
    throw new Refused(`${at} does not say one of header and query`)
  if (query === undefined) {
    const fault = headerFault(header)
    if (fault !== null) throw new Refused(`${at}.header ${fault}`)
    return { header: header as string }
  }
  if (typeof query !== 'string' || !PARAMETER.test(query))
    throw new Refused(`${at}.query is not the name of a parameter of an address`)
  return { query }
}

function credentialOf(value: unknown, at: string, before: readonly string[]): OutboundCredential {
  if (!isFields(value)) throw new Refused(`${at} is not an object`)
  const { name, title, format } = value
  if (typeof name !== 'string' || !SETTING_ID.test(name))
    throw new Refused(`${at}.name is not the name of a setting item`)
  if (before.includes(name)) throw new Refused(`${at}.name ${name} is the name of another one`)
  if (typeof title !== 'string' || title.trim() === '') throw new Refused(`${at}.title is empty`)
  const place = credentialPlaceOf(value, at)
  if (typeof format !== 'string' || format.split('{}').length !== 2)
    throw new Refused(`${at}.format does not have one {} where the value goes`)
  return { name, title, ...place, format }
}

function outboundOf(value: unknown, at: string): Outbound {
  if (!isFields(value)) throw new Refused(`${at} is not an object`)
  const { hosts, credentials } = value
  if (!Array.isArray(hosts) || hosts.length === 0)
    throw new Refused(`${at}.hosts is not a list of one host or more`)
  const stray = hosts.findIndex(host => !isHost(host))
  if (stray >= 0)
    throw new Refused(
      `${at}.hosts[${stray}]: ${JSON.stringify(hosts[stray])} is not a lower-case host name or IPv4 address with an optional port`,
    )
  if (credentials === undefined) return { hosts: hosts as string[] }
  if (!Array.isArray(credentials)) throw new Refused(`${at}.credentials is not a list`)
  const read: OutboundCredential[] = []
  credentials.forEach((each, index) => {
    const names = read.map(one => one.name)
    read.push(credentialOf(each, `${at}.credentials[${index}]`, names))
  })
  return { hosts: hosts as string[], credentials: read }
}

const MAX_OAUTH_CLIENTS = 8

function oauthOf(
  value: unknown,
  at: string,
): Readonly<{ clients: readonly OAuthClientDeclaration[] }> {
  if (!isFields(value)) throw new Refused(`${at} is not an object`)
  const { clients } = value
  if (!Array.isArray(clients) || clients.length === 0 || clients.length > MAX_OAUTH_CLIENTS)
    throw new Refused(`${at}.clients is not a list of one to ${String(MAX_OAUTH_CLIENTS)} clients`)
  const read: OAuthClientDeclaration[] = []
  clients.forEach((each, index) => {
    const here = `${at}.clients[${index}]`
    if (!isFields(each)) throw new Refused(`${here} is not an object`)
    const { issuer, title } = each
    if (typeof issuer !== 'string' || !/^https:\/\/[^\s/?#]+(?:\/[^\s?#]*)?$/u.test(issuer))
      throw new Refused(`${here}.issuer is not an https address of an authorization server`)
    if (read.some(one => one.issuer === issuer))
      throw new Refused(`${here}.issuer ${issuer} is the issuer of another one`)
    if (typeof title !== 'string' || title.trim() === '')
      throw new Refused(`${here}.title is empty`)
    read.push({ issuer, title })
  })
  return { clients: read }
}

const MAX_OPERATOR_ROWS = 4
const ROW_ID = /^[a-z][a-z0-9-]{0,63}$/u

function operatorOf(value: unknown): Readonly<{ rows: readonly OperatorRow[] }> {
  const rows = isFields(value) ? value['rows'] : undefined
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_OPERATOR_ROWS)
    throw new Refused(`operator.rows is not a list of one to ${String(MAX_OPERATOR_ROWS)} rows`)
  const read: OperatorRow[] = []
  rows.forEach((each: unknown, index) => {
    const at = `operator.rows[${index}]`
    if (!isFields(each)) throw new Refused(`${at} is not an object`)
    const { id, title, directory, requires } = each
    if (typeof id !== 'string' || !ROW_ID.test(id))
      throw new Refused(
        `${at}.id ${JSON.stringify(id)} is not lower-case letters, digits and hyphens`,
      )
    if (read.some(one => one.id === id))
      throw new Refused(`${at}.id ${id} is the id of another one`)
    if (typeof directory !== 'string' || !insidePackage(directory))
      throw new Refused(`${at}.directory is not a path inside the package`)
    if (typeof title !== 'string' || title.trim() === '') throw new Refused(`${at}.title is empty`)
    if (!Array.isArray(requires) || !requires.every(isName))
      throw new Refused(`${at}.requires is not a list of service names`)
    read.push({ id, title, directory, requires: requires as readonly string[] })
  })
  return { rows: read }
}

function sideOf(value: unknown, side: SideName): Side {
  if (!isFields(value)) throw new Refused(`${side} is not an object`)
  const { needs, members, outbound, oauth } = value
  if (!Array.isArray(members)) throw new Refused(`${side}.members is not a list`)
  const named = needs === undefined || (Array.isArray(needs) && needs.every(isName))
  if (!named) throw new Refused(`${side}.needs is not a list of names`)
  if (outbound !== undefined && side === 'client')
    throw new Refused('client.outbound: only the server side reaches out; write it under server')
  if (oauth !== undefined && side === 'client')
    throw new Refused(
      'client.oauth: OAuth clients are used by the server side; write it under server',
    )
  return {
    ...(needs !== undefined && { needs: needs as readonly string[] }),
    members: members.map((member, index) => memberOf(member, `${side}.members[${index}]`)),
    ...(outbound !== undefined && { outbound: outboundOf(outbound, `${side}.outbound`) }),
    ...(oauth !== undefined && { oauth: oauthOf(oauth, `${side}.oauth`) }),
  }
}

const isName = (value: unknown): boolean => typeof value === 'string' && value !== ''

function nameOf(name: unknown): string {
  if (typeof name === 'string' && NAME.test(name)) return name
  throw new Refused(
    `the name ${JSON.stringify(name)} is not lower-case letters, digits and hyphens`,
  )
}

function summaryOf(summary: unknown): string {
  if (typeof summary === 'string' && summary.trim() !== '') return summary
  throw new Refused('the summary is empty')
}

function kindOf(kind: unknown): PluginKind | undefined {
  if (kind === undefined) return undefined
  const known = KINDS.find(one => one === kind)
  if (known !== undefined) return known
  throw new Refused(
    `the kind ${JSON.stringify(kind)} is not one this reader knows; it knows ${KINDS.join(', ')}`,
  )
}

function manifestOf(value: unknown): PluginManifest {
  if (!isFields(value)) throw new Refused('the manifest is not an object')
  const { schema, client, server } = value
  if (schema !== MANIFEST_SCHEMA)
    throw new Refused(
      `the manifest is of schema ${String(schema)}; this reader knows schema ${MANIFEST_SCHEMA}`,
    )
  const kind = kindOf(value['kind'])
  const name = nameOf(value['name'])
  const summary = summaryOf(value['summary'])
  const sides = {
    ...(client !== undefined && { client: sideOf(client, 'client') }),
    ...(server !== undefined && { server: sideOf(server, 'server') }),
  }
  for (const side of ['client', 'server'] as const)
    sides[side]?.members.forEach((member, index) => {
      const fault = optionalFault(name, member, side, `${side}.members[${index}]`)
      if (fault !== undefined) throw new Refused(fault)
    })
  return {
    schema: MANIFEST_SCHEMA,
    name,
    summary,
    ...(kind !== undefined && { kind }),
    ...sides,
    ...(value['operator'] !== undefined && { operator: operatorOf(value['operator']) }),
  }
}

/** Reads the text of a `plugin.json`: the manifest as written, or the first thing that is wrong with it. */
export function readManifest(text: string): ManifestRead {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { kind: 'refused', reason: 'the manifest is not JSON' }
  }
  try {
    const manifest = manifestOf(value)
    const unread = Object.keys(value as Fields).filter(field => !READ.includes(field))
    return { kind: 'read', manifest, unread: unread.sort() }
  } catch (error) {
    if (error instanceof Refused) return { kind: 'refused', reason: error.message }
    throw error
  }
}
