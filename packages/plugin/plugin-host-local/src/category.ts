import {
  digestBytes,
  heldPoint,
  judgePackageContent,
  readBodyText,
  withinDirectory,
  type BodyContract,
  type CategoryDisplay,
  type CategoryListing,
  type CategoryView,
  type JsonValue,
  type PackageLayout,
  type PackageReader,
  type PackageRejection,
} from '@omne-harness/assets'
import { placementFields } from '@omne-harness/credential-place'
import { writeJsonText } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  IMAGE_HEAD_BYTES,
  IMAGE_SUFFIXES,
  MANIFEST_FILE,
  MODULE_HEAD_BYTES,
  MODULE_SUFFIXES,
  imageFault,
  moduleFault,
  judgePackage,
  membersOf,
  optionalFault,
  readManifest,
  type OutboundCredential,
  type PlacedMember,
  type PluginManifest,
} from '@omne-harness/plugin-protocol'
import type { Shape } from '@omne-harness/shape'
import { placedAt, type PlacedData } from './placed.ts'
import { SKIN_CATEGORY, plainFault, skinFault } from './skin-category.ts'

export const PLUGIN_CATEGORY = 'plugin'

type Fault = (manifest: PluginManifest) => string | null

export const pluginCategoryDisplay: CategoryDisplay = Object.freeze({
  title: '插件',
  summary:
    '一份清单列出若干成员，每个成员是某个拓展点上的一项；装上就一起生效，卸下就一起回来。落在别的插件声明的拓展点上、标了可选的成员例外：那个点不在或不收它时只有它不生效，别的照常。',
  when: '你要一次带来好几样东西，而且它们要一起生效、一起撤走时，做这一类。借别的插件的拓展点锦上添花的那几项标成可选，那个插件没装时这一份照常可用。',
  trial: '发布之后 OmneExtensions show 这一份：每个成员放在哪、生没生效、出过什么事都写着。',
  creation: '一个目录，根下有 plugin.json；清单里写到的文件与目录放在它旁边。',
  authoring: [
    'plugin.json, whole and minimal:',
    '{"schema":1,"name":"brand-green","summary":"One sentence on what it does.","client":{"members":[{"point":"<point>","key":"<key>","data":{}}]}}',
    'Fill <point>, <key> and the data from OmneExtensionPoints show <point>: it says whether plugins may put there and gives a member to copy.',
    'A manifest has schema (always 1), name (lower-case letters, digits and hyphens), summary, client and server; kind is written by a skin alone (category skin). A field of any other name is refused, named.',
    'A member names a point and a key and gives exactly one of: data (a JSON value); module with export (a .js file in this directory and the name it exports); directory (a directory in this directory). On a point another plugin declares it may write "optional": true: while that point is absent, only it waits, and if that point does not take it, only it is left out.',
    'Members of the interface go under client, members of the server under server; server.outbound lists the hosts its code may reach and the credentials a person sets for it. OmneExtensionPoints show with the name of a point says what that point takes and gives a member to copy.',
  ].join('\n'),
})

export const pluginPluginsPoint = heldPoint({
  name: 'plugin.plugins',
  key: 'the plugin name',
  summary:
    'The plugins held: each is a manifest of members, and its members are put when it is loaded.',
})

/** A plugin package is held to no most: not in the number of its files, nor in the size of one or of all. */
export const PLUGIN_PACKAGE_LIMITS = Object.freeze({
  files: Number.MAX_SAFE_INTEGER,
  fileBytes: Number.MAX_SAFE_INTEGER,
  totalBytes: Number.MAX_SAFE_INTEGER,
})

const BODY_LIMITS = Object.freeze({
  maxBytes: 1024 * 1024,
  maxDepth: 32,
  maxItems: 50_000,
  maxMembers: 1024,
  maxStringLength: 65_536,
  maxNumberLength: 32,
})

type Verdict =
  | Readonly<{ ok: true; asks?: readonly MemberSettingItem[] }>
  | Readonly<{ unfit: string }>
  | Readonly<{ unavailable: true }>

const FIT: Verdict = Object.freeze({ ok: true })

/** What a rejection of a package says, as one word a reader can act on. */
function said(rejection: PackageRejection): string {
  if (rejection.kind === 'limit-exceeded') return `limit-exceeded:${rejection.limit}`
  if (rejection.kind === 'invalid-package' || rejection.kind === 'record-rejected')
    return rejection.reason
  return rejection.kind === 'source-failed' ? `source-failed:${rejection.failure}` : rejection.kind
}

async function asksOf(
  contract: BodyContract,
  body: JsonValue,
  key: string,
): Promise<readonly MemberSettingItem[]> {
  const declared = await contract.settings?.(body, { capabilityName: key })
  return (declared?.items ?? [])
    .filter(({ presentation }) => presentation.byPerson === true)
    .map(item => ({ category: contract.category, key, item }))
}

async function judgeDirectory(
  contract: BodyContract,
  pkg: PackageReader,
  directory: string,
  key: string,
): Promise<Verdict> {
  const judged = await judgePackageContent(contract, withinDirectory(pkg, directory), key)
  if ('ok' in judged) return { ok: true, asks: await asksOf(contract, judged.ok.body, key) }
  const { failure } = judged
  return failure.kind === 'source-failed' && failure.failure === 'unavailable'
    ? { unavailable: true }
    : { unfit: `the category ${contract.category} says ${said(failure)}` }
}

export const dataBody = (data: unknown) => readBodyText(JSON.stringify(data), BODY_LIMITS)

async function judgeData(contract: BodyContract, data: unknown, key: string): Promise<Verdict> {
  const read = dataBody(data)
  if (read.kind !== 'ok') return { unfit: `the category ${contract.category} says ${read.kind}` }
  const judged = await contract.judge(read.value, { capabilityName: key })
  return judged.ok ? FIT : { unfit: `the category ${contract.category} says ${judged.rejected}` }
}

export function noMemberOf(category: string, creation: string): string | undefined {
  if (category === PLUGIN_CATEGORY || category === SKIN_CATEGORY)
    return `a plugin does not hold a ${category}`
  if (creation === 'none')
    return `the category ${category} is not created through the general entry`
  return undefined
}

/** Judges one member that points at the point of a usable category, by the contract of that category. */
async function judgeByCategory(
  listing: CategoryListing,
  contract: BodyContract,
  { side, member }: PlacedMember,
  pkg: PackageReader,
): Promise<Verdict> {
  const { category, creation } = listing
  const none = noMemberOf(category, creation)
  if (none !== undefined) return { unfit: none }
  if (side === 'client')
    return {
      unfit: `the point of the category ${category} is on the server; write the member on the server side`,
    }
  if (creation === 'directory')
    return 'directory' in member
      ? judgeDirectory(contract, pkg, member.directory, member.key)
      : { unfit: `the category ${category} takes a directory` }
  return 'data' in member
    ? judgeData(contract, member.data, member.key)
    : { unfit: `the category ${category} takes data` }
}

async function judgeMember(
  categories: CategoryView,
  placed: PlacedMember,
  pkg: PackageReader,
): Promise<Verdict> {
  const standing = categories.atPoint(placed.member.point, null)
  if (standing === undefined) return FIT
  if ('unusable' in standing) return { unavailable: true }
  const contract = categories.lookup(standing.category, null)
  return contract === undefined
    ? { unavailable: true }
    : judgeByCategory(standing, contract, placed, pkg)
}

const UNAVAILABLE = fail({ kind: 'source-failed', failure: 'unavailable' } as const)
const invalid = (reason: string) => fail({ kind: 'invalid-package', reason } as const)

type Rejected = ReturnType<typeof invalid> | Outcome<never, PackageRejection>

const HEAD_BYTES = Math.max(IMAGE_HEAD_BYTES, MODULE_HEAD_BYTES)
const NAMED: readonly string[] = [...IMAGE_SUFFIXES, ...MODULE_SUFFIXES]

async function misnamedFile(
  pkg: PackageReader,
  entries: readonly Readonly<{ path: string; digest: string }>[],
): Promise<Rejected | null> {
  for (const { path, digest } of entries) {
    if (!NAMED.some(suffix => path.endsWith(suffix))) continue
    const opened = await pkg.open(path, digest)
    if (!('ok' in opened)) return fail({ kind: 'source-failed', failure: opened.failure })
    const head = opened.ok.subarray(0, HEAD_BYTES)
    const fault = imageFault(path, head) ?? moduleFault(path, head)
    if (fault !== null) return invalid(fault)
  }
  return null
}

function notJson(text: string): string | null {
  try {
    JSON.parse(text)
    return null
  } catch (error) {
    const at = /position (\d+)/u.exec(error instanceof Error ? error.message : '')?.[1]
    const line =
      at === undefined ? '' : ` line ${String(text.slice(0, Number(at)).split('\n').length)}`
    return `not-json: ${MANIFEST_FILE}${line}`
  }
}

async function readPackage(
  pkg: PackageReader,
  fault: Fault,
): Promise<Outcome<Readonly<{ manifest: PluginManifest; body: JsonValue }>, PackageRejection>> {
  const listed = await pkg.manifest()
  if (!('ok' in listed)) return fail({ kind: 'source-failed', failure: listed.failure })
  const entry = listed.ok.entries.find(found => found.path === MANIFEST_FILE)
  if (entry === undefined) return invalid(`manifest-missing: the package has no ${MANIFEST_FILE}`)
  const opened = await pkg.open(entry.path, entry.digest)
  if (!('ok' in opened)) return fail({ kind: 'source-failed', failure: opened.failure })
  const text = new TextDecoder().decode(opened.ok)
  const read = readManifest(text)
  if (read.kind === 'refused') return invalid(notJson(text) ?? read.reason)
  const held = judgePackage(read.manifest, listed.ok.entries)
  if (!held.ok) return invalid(held.reason)
  const untrue = await misnamedFile(pkg, listed.ok.entries)
  if (untrue !== null) return untrue
  const unfit = fault(read.manifest)
  if (unfit !== null) return invalid(unfit)
  const body = readBodyText(text, BODY_LIMITS)
  if (body.kind === 'ok' && asksIn(body.value) !== null)
    return invalid(`${MANIFEST_FILE} has the field ${ASKS}, which only the host keeps`)
  return body.kind === 'ok'
    ? succeed({ manifest: read.manifest, body: body.value })
    : invalid(`the manifest is beyond what a body may be: ${body.kind}`)
}

const ASKS = 'memberAsks'

function withAsks(
  body: JsonValue,
  asks: readonly MemberSettingItem[],
): Outcome<JsonValue, PackageRejection> {
  if (asks.length === 0 || body.kind !== 'object') return succeed(body)
  const read = readBodyText(JSON.stringify(asks), BODY_LIMITS)
  return read.kind === 'ok'
    ? succeed({ ...body, entries: [...body.entries, { key: ASKS, value: read.value }] })
    : invalid(`what its members ask a person is beyond what a body may be: ${read.kind}`)
}

/** The manifest as its author wrote it, without what the host keeps beside it. */
export const writtenText = ({ entries }: Extract<JsonValue, { kind: 'object' }>): string =>
  writeJsonText({
    kind: 'object',
    entries: entries.filter(({ key }) => key !== 'manifest' && key !== ASKS),
  })

function asksIn(body: unknown): readonly MemberSettingItem[] | null {
  const tree = body as JsonValue | null
  if (typeof tree !== 'object' || tree?.kind !== 'object') return null
  const kept = tree.entries.find(({ key }) => key === ASKS)?.value
  return kept === undefined ? null : (JSON.parse(writeJsonText(kept)) as MemberSettingItem[])
}

function layoutOf(categories: CategoryView, namespace: string, fault: Fault): PackageLayout {
  return {
    namespace,
    heldOnly: true,
    limits: PLUGIN_PACKAGE_LIMITS,
    nameAt: `${MANIFEST_FILE}#/name`,
    async inspect(pkg) {
      const read = await readPackage(pkg, fault)
      if (!('ok' in read)) return read
      const asks: MemberSettingItem[] = []
      for (const placed of membersOf(read.ok.manifest)) {
        const verdict = await judgeMember(categories, placed, pkg)
        if ('unavailable' in verdict) return UNAVAILABLE
        const { at, member } = placed
        if ('unfit' in verdict)
          return invalid(`${at} (${member.point}, ${member.key}): ${verdict.unfit}`)
        asks.push(...(verdict.asks ?? []))
      }
      return withAsks(read.ok.body, asks)
    },
  }
}

/** The manifest a body carries: the body is the manifest as written, with the file list of its package beside it. */
function manifestOf(body: unknown): PluginManifest | string {
  const tree = body as JsonValue | null
  if (typeof tree !== 'object' || tree === null || tree.kind !== 'object')
    return 'the body is not a manifest'
  const read = readManifest(writtenText(tree))
  return read.kind === 'read' ? read.manifest : read.reason
}

function judged(fault: Fault): BodyContract['judge'] {
  return (body, context) => {
    const manifest = manifestOf(body)
    if (typeof manifest === 'string') return { ok: false, rejected: manifest }
    const unfit = fault(manifest)
    if (unfit !== null) return { ok: false, rejected: unfit }
    const published = context?.capabilityName
    return published === undefined || published === manifest.name
      ? { ok: true }
      : {
          ok: false,
          rejected: `name-mismatch: the manifest names ${manifest.name}; it is published as ${published}`,
        }
  }
}

type Summed = Readonly<{ title: string; description: string }>

const byName = ({ name, summary }: PluginManifest): Summed => ({
  title: name,
  description: summary,
})

const TITLE_ENDS = '：'

function skinSummed(manifest: PluginManifest): Summed {
  const at = manifest.summary.indexOf(TITLE_ENDS)
  const title = at < 0 ? '' : manifest.summary.slice(0, at).trim()
  const rest = at < 0 ? '' : manifest.summary.slice(at + TITLE_ENDS.length).trim()
  return title === '' || rest === '' ? byName(manifest) : { title, description: rest }
}

const text = { kind: 'text' } as const

const member: Shape = {
  kind: 'object',
  says: 'one member: a point, a key, and exactly one of data, module or directory',
  fields: {
    point: { shape: text },
    key: { shape: text },
    id: { shape: text, optional: true },
    rank: { shape: { kind: 'number' }, optional: true },
    title: { shape: text, optional: true },
    optional: {
      shape: { kind: 'literal', values: [true] },
      optional: true,
      says: 'true: on a point another plugin declares, this member waits alone',
    },
    data: { shape: { kind: 'json' }, optional: true },
    module: { shape: text, optional: true, says: 'a .js file of this directory' },
    export: { shape: text, optional: true, says: 'the name that file exports' },
    directory: { shape: text, optional: true, says: 'a directory of this directory' },
  },
}

const side: Shape = {
  kind: 'object',
  fields: {
    needs: { shape: { kind: 'array', item: text }, optional: true },
    members: { shape: { kind: 'array', item: member } },
    outbound: {
      optional: true,
      says: 'the hosts this side may reach and the credentials a person sets for it',
      shape: {
        kind: 'object',
        fields: {
          hosts: { shape: { kind: 'array', item: text } },
          credentials: {
            optional: true,
            shape: {
              kind: 'array',
              item: {
                kind: 'object',
                fields: { name: { shape: text }, title: { shape: text }, ...placementFields },
              },
            },
          },
        },
      },
    },
    oauth: {
      optional: true,
      shape: {
        kind: 'object',
        fields: {
          clients: {
            shape: {
              kind: 'array',
              item: { kind: 'object', fields: { issuer: { shape: text }, title: { shape: text } } },
            },
          },
        },
      },
    },
  },
}

const manifestShape: Shape = {
  kind: 'object',
  says: 'one plugin manifest: a skin writes kind and a client side alone, a plain plugin may write both',
  fields: {
    schema: { shape: { kind: 'literal', values: [1] } },
    name: { shape: text, says: 'the name it is published under' },
    summary: { shape: text, says: 'one sentence on what it does' },
    kind: { shape: { kind: 'literal', values: ['skin'] }, optional: true },
    client: { shape: side, optional: true },
    server: { shape: side, optional: true },
    writtenFor: {
      optional: true,
      says: 'the version of each point it was written for, by the point: impact says where another is here',
      shape: { kind: 'record', value: text },
    },
    operator: {
      optional: true,
      says: 'rows the operator of a deployment may add: each runs only once a person who acts as the operator agrees',
      shape: {
        kind: 'object',
        fields: {
          rows: {
            shape: {
              kind: 'array',
              item: {
                kind: 'object',
                fields: {
                  id: { shape: text, says: 'the row id it runs under' },
                  title: { shape: text, says: 'what the person agrees to, in one line' },
                  directory: {
                    shape: text,
                    says: 'a version directory of an external row in this package',
                  },
                  requires: { shape: { kind: 'array', item: text }, says: 'the services it needs' },
                },
              },
            },
          },
        },
      },
    },
    [ASKS]: {
      optional: true,
      shape: {
        kind: 'opaque',
        name: 'questions of its members',
        says: 'kept by the host: what the directories of its members have a person decide',
      },
    },
    manifest: {
      optional: true,
      shape: {
        kind: 'opaque',
        name: 'file list',
        says: 'the files of the directory it was read from',
      },
    },
  },
}

function packageContract(
  categories: CategoryView,
  category: string,
  namespace: string,
  fault: Fault,
  summed: (manifest: PluginManifest) => Summed = byName,
): BodyContract {
  return {
    category,
    schema: { kind: 'null' },
    shape: manifestShape,
    layout: layoutOf(categories, namespace, fault),
    judge: judged(fault),
    deriveDeclarations: () => ({ entries: [] }),
    references: () => [],
    summarize(body) {
      const manifest = manifestOf(body)
      if (typeof manifest === 'string') throw new Error(manifest)
      return { ...summed(manifest), facts: [] }
    },
  }
}

type SettingDefinitions = NonNullable<Awaited<ReturnType<NonNullable<BodyContract['settings']>>>>
type SettingItem = SettingDefinitions['items'][number]

const OUTBOUND_SETTINGS = 'plugin.outbound'
const CREDENTIALS_GROUP = 'credentials'

const placeOf = (credential: OutboundCredential): string =>
  'header' in credential ? `请求头 ${credential.header}` : `网址参数 ${credential.query}`

const credentialItem = (credential: OutboundCredential): SettingItem => ({
  id: credential.name,
  groupId: CREDENTIALS_GROUP,
  category: 'placement-identity',
  presentation: {
    title: credential.title,
    description: `这份 plugin 向外发请求时带的凭据，放进${placeOf(credential)}。`,
    impact: '下一次请求带上新值；没有设时带这份凭据的请求被拒。',
    clear: '这一层不再提供这份凭据。',
    adoption: 'next-read',
  },
  valueSchema: { type: 'string', minLength: 1 },
  default: { kind: 'absent' },
  merge: 'override',
  sensitivity: 'secret',
})

const OUTBOUND_GROUP = (name: string) => ({
  id: CREDENTIALS_GROUP,
  parentId: null,
  title: '凭据',
  description: `plugin ${name} 向外发请求时由宿主放进请求的凭据。`,
  order: 0,
})

const OAUTH_GROUP = 'oauth-clients'

export function oauthClientItems(n: number): Readonly<{ id: string; secret: string }> {
  return { id: `oauth-${String(n)}-client-id`, secret: `oauth-${String(n)}-client-secret` }
}

export function placesServerMember(body: unknown, point: string, key?: string): boolean {
  const manifest = manifestOf(body)
  if (typeof manifest === 'string') return false
  return (manifest.server?.members ?? []).some(
    member => member.point === point && (key === undefined || member.key === key),
  )
}

export function oauthClientsOf(body: unknown): readonly Readonly<{
  issuer: string
  title: string
  items: ReturnType<typeof oauthClientItems>
}>[] {
  const manifest = manifestOf(body)
  if (typeof manifest === 'string') return []
  return (manifest.server?.oauth?.clients ?? []).map((client, index) => ({
    ...client,
    items: oauthClientItems(index + 1),
  }))
}

function oauthItems(manifest: PluginManifest): readonly SettingItem[] {
  return (manifest.server?.oauth?.clients ?? []).flatMap((client, index) => {
    const { id, secret } = oauthClientItems(index + 1)
    const item = (itemId: string, title: string, what: string): SettingItem => ({
      id: itemId,
      groupId: OAUTH_GROUP,
      category: 'placement-identity',
      presentation: {
        title: `${client.title}：${title}`,
        description: `这份 plugin 带来的接入点连到 ${client.issuer} 时用的 OAuth 客户端的${what}；接入点自己填了客户端时用它自己的。`,
        impact: '下一次连接用新值；已经连上的不受影响。',
        clear: '这一层不再提供它；没有别的客户端时，连接答要先填 OAuth 客户端。',
        adoption: 'next-read',
      },
      valueSchema: { type: 'string', minLength: 1 },
      default: { kind: 'absent' },
      merge: 'override',
      sensitivity: 'secret',
    })
    return [item(id, '客户端 ID', '客户端 ID'), item(secret, '客户端 secret', '客户端 secret')]
  })
}

const OAUTH_SETTINGS_GROUP = (name: string) => ({
  id: OAUTH_GROUP,
  parentId: null,
  title: 'OAuth 客户端',
  description: `plugin ${name} 带来的接入点连接时用的 OAuth 客户端。`,
  order: 0,
})

export type MemberSettingItem = Readonly<{ category: string; key: string; item: SettingItem }>

const GATE_ID = /^[a-z][a-z0-9-]{0,47}$/u
const PLAIN_KEY = /^[a-z0-9][a-z0-9-]*$/u

export function memberItemId(category: string, key: string, item: string): string {
  const plain = `${category}-${key}-${item}`
  if (PLAIN_KEY.test(key) && !item.includes('-') && GATE_ID.test(plain)) return plain
  const digest = digestBytes(new TextEncoder().encode(key)).replace(/^sha256:/u, '')
  return `${category}-x${digest.slice(0, 32)}-${item}`
}

async function itemsOfMember(
  categories: CategoryView,
  { side, member }: PlacedMember,
): Promise<readonly MemberSettingItem[]> {
  if (side !== 'server' || !('data' in member)) return []
  const standing = categories.atPoint(member.point, null)
  if (standing === undefined || 'unusable' in standing) return []
  const contract = categories.lookup(standing.category, null)
  const read = dataBody(member.data)
  if (contract?.settings === undefined || read.kind !== 'ok') return []
  const declared = await contract.settings(read.value, { capabilityName: member.key })
  return (declared?.items ?? []).map(item => ({
    category: standing.category,
    key: member.key,
    item,
  }))
}

export async function memberSettingItems(
  categories: CategoryView,
  body: unknown,
): Promise<readonly MemberSettingItem[]> {
  const manifest = manifestOf(body)
  if (typeof manifest === 'string') throw new Error(manifest)
  const found = await Promise.all(
    membersOf(manifest).map(placed => itemsOfMember(categories, placed)),
  )
  return found.flat()
}

type Group = SettingDefinitions['groups'][number]

const memberGroup = (category: string, key: string): Omit<Group, 'order'> => ({
  id: `${category}:${key}`,
  parentId: null,
  title: key,
  description: `这份 plugin 带来的 ${key}（${category}）要的秘密。`,
})
const asksGroup = (category: string, key: string): Omit<Group, 'order'> => ({
  id: `${category}:${key}:asks`,
  parentId: null,
  title: key,
  description: `这份 plugin 带来的 ${key} 想请你放行的事，缺省都关着。`,
})

function ofMembers(members: readonly MemberSettingItem[], groupOf: typeof memberGroup) {
  const groups = new Map(
    members.map(({ category, key }) => [groupOf(category, key).id, { category, key }]),
  )
  return {
    groups: [...groups.values()].map(({ category, key }) => groupOf(category, key)),
    items: members.map(({ category, key, item }) => ({
      ...item,
      id: memberItemId(category, key, item.id),
      groupId: groupOf(category, key).id,
    })),
  }
}

const titled = ({ category, key, item }: MemberSettingItem): MemberSettingItem => ({
  category,
  key,
  item: {
    ...item,
    presentation: { ...item.presentation, title: `${key}：${item.presentation.title}` },
  },
})

function settingsOf(
  manifest: PluginManifest,
  members: readonly MemberSettingItem[],
  asks: readonly MemberSettingItem[],
): SettingDefinitions | null {
  const credentials = manifest.server?.outbound?.credentials ?? []
  const secrets = members.filter(({ item }) => item.sensitivity === 'secret').map(titled)
  const oauth = oauthItems(manifest)
  if (credentials.length + secrets.length + oauth.length + asks.length === 0) return null
  const secret = ofMembers(secrets, memberGroup)
  const asked = ofMembers(asks, asksGroup)
  const content = {
    providerId: OUTBOUND_SETTINGS,
    definitionId: manifest.name,
    groups: [
      ...(credentials.length === 0 ? [] : [OUTBOUND_GROUP(manifest.name)]),
      ...(oauth.length === 0 ? [] : [OAUTH_SETTINGS_GROUP(manifest.name)]),
      ...[...secret.groups, ...asked.groups].map((group, index) => ({
        ...group,
        order: index + 1,
      })),
    ],
    items: [...credentials.map(credentialItem), ...oauth, ...secret.items, ...asked.items],
  }
  const version = digestBytes(new TextEncoder().encode(JSON.stringify(content)))
  return { ...content, version }
}

export function pluginManifestOf(body: unknown): PluginManifest | undefined {
  const manifest = manifestOf(body)
  return typeof manifest === 'string' ? undefined : manifest
}

export function placedData(
  body: unknown,
  point: string,
): Readonly<{ name: string; items: readonly PlacedData[] }> | undefined {
  const manifest = manifestOf(body)
  if (typeof manifest === 'string') return undefined
  return { name: manifest.name, items: placedAt(manifest.server?.members ?? [], point) }
}

export function serverAsks(
  body: unknown,
): Readonly<{ needs: readonly string[]; reachesOut: boolean }> | undefined {
  const manifest = manifestOf(body)
  if (typeof manifest === 'string') return undefined
  const { needs = [], outbound } = manifest.server ?? {}
  return { needs, reachesOut: outbound !== undefined }
}

function officialOptionalFault(
  manifest: PluginManifest,
  official: ((host: string) => boolean) | undefined,
): string | null {
  const members = manifest.server?.members ?? []
  for (const [index, member] of members.entries()) {
    const at = `server.members[${index}]`
    const fault = optionalFault(manifest.name, member, 'server', at, official)
    if (fault !== undefined) return fault
  }
  return null
}

/** Plugin as a category. A manifest that says it is a skin is not held here; `official` says which hosts of points are the application's. */
export function pluginBodyContract(
  categories: CategoryView,
  official?: (host: string) => boolean,
): BodyContract {
  const fault: Fault = manifest => plainFault(manifest) ?? officialOptionalFault(manifest, official)
  return {
    ...packageContract(categories, PLUGIN_CATEGORY, 'plugins', fault),
    async settings(body) {
      const manifest = manifestOf(body)
      if (typeof manifest === 'string') throw new Error(manifest)
      return settingsOf(manifest, await memberSettingItems(categories, body), asksIn(body) ?? [])
    },
  }
}

/** Skin as a category: the contract of Plugin, narrowed to a manifest that says it is a skin and writes no server side. */
export function skinBodyContract(categories: CategoryView): BodyContract {
  return packageContract(categories, SKIN_CATEGORY, 'skins', skinFault, skinSummed)
}
