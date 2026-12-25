import {
  digestBytes,
  isReadBody,
  readBodyText,
  readSnapshot,
  refusal,
  type BodyContract,
  type SyncBodyContract,
  type CategoryDisplay,
  type JudgeContext,
  type Judgment,
} from '@omne-harness/assets'
import type { Shape } from '@omne-harness/shape'

export const mcpCategoryDisplay: CategoryDisplay = Object.freeze({
  title: 'MCP',
  summary: '按地址接入的 MCP 服务端，它的动作作为工具交给代理。',
  when: '你要用的能力已经有一个 MCP 服务端提供了，不必自己写代码时，做这一类。',
  trial: '发布之后用 Tools search 找它的前缀：它的动作就在那里，execute 调得动。',
  creation:
    '一份数据：名字、传输（streamable-http）与认证（none、static、oauth）；地址与密钥是建好之后这一份的设置。',
  authoring: [
    'An MCP endpoint is data, not a directory: publish with data {"name":"<the name it is published under>","transport":"streamable-http","auth":"none"}. auth is none, static (a key) or oauth.',
    'omne reaches a server only at an address. It does not read .mcp.json and does not start a command: a server that only runs as a local command (npx, uvx, stdio) cannot be added. Say so, and look for a hosted address of the same server.',
    'Then give it its address: configure with category mcp, the name, item target and value "https://.../mcp" (http only on 127.0.0.1 or localhost).',
    'auth static: the key is a secret, set by the person on the 资产 page, tab MCP, in the section of this endpoint (凭据). Tell them so; never ask for a key in the chat.',
    'auth oauth: the person clicks 连接 in that section and agrees in the browser. If the server wants an application registered first (GitHub does), the section says what to register and where its client identifier goes.',
    'When the server reads the key anywhere but Authorization: Bearer <key>, say where in credential: {"header":"X-api-key","format":"{}"} or {"query":"key","format":"{}"}. Never put a key in the address.',
    'When some actions only look and others spend or change something, divide them in gates: [{"id":"query","title":"<what these do>","actions":["<action>", ...]},{"id":"invoke","ceiling":"ask"}]. Each gate is a permission the person sets; invoke is every action no other gate names, those the server adds later too, and ceiling ask makes each of its calls ask.',
    'Its actions are one tool, mcp__<name>, with a command for each action: find it with Tools search (query the name) and call it with Tools execute. The first call asks the person.',
    'A plugin can bring endpoints too: a member on the point mcp.endpoints with the same data. Each one has its own permission and, with auth static, its own key; the person sets those and its address on the 插件 page, in the section 设置与权限 of that plugin.',
  ].join('\n'),
})
import { judgeJsonValue, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { ENDPOINT_BODY_SCHEMA } from './endpoint-schema.ts'
import {
  placementFields,
  readPlacement,
  type CredentialPlacement,
} from '@omne-harness/credential-place'
import {
  endpointGatesOf,
  endpointGatesShape,
  governedGatesOf,
  INVOKE_GATE,
  type GovernedGate,
} from './endpoint-gates.ts'
import { hasOnly, isObject, itemsOf, member, textOf } from './json.ts'
import { isConnectionTarget, isEndpointName } from './brands.ts'
import type { AuthKind, EndpointDefaults, EndpointDefinition } from './values.ts'

export type EndpointBodyRejection =
  | 'malformed'
  | 'name-mismatch'
  | 'transport-unknown'
  | 'auth-unknown'
  | 'scopes-invalid'
  | 'defaults-invalid'
  | 'credential-invalid'
  | 'gates-invalid'

const BODY_MEMBERS = [
  'name',
  'transport',
  'auth',
  'scopes',
  'defaults',
  'credential',
  'gates',
] as const
const MAX_SCOPES = 64
// RFC 6749 3.3: a scope token is visible ASCII without space, quote or backslash.
const SCOPE_TOKEN = /^[\x21\x23-\x5b\x5d-\x7e]{1,512}$/u
const AUTH_KINDS: readonly AuthKind[] = ['none', 'static', 'oauth']

function isAuthKind(value: string): value is AuthKind {
  return AUTH_KINDS.some(known => known === value)
}

export function parseEndpointBody(
  body: unknown,
  capabilityName?: string,
): Outcome<EndpointDefinition, EndpointBodyRejection> {
  const judged = judgeJsonValue(body)
  if ('rejected' in judged || !isObject(judged.ok) || !hasOnly(judged.ok, BODY_MEMBERS))
    return fail('malformed')
  const document = judged.ok
  const name = textOf(member(document, 'name'))
  const transport = textOf(member(document, 'transport'))
  const auth = textOf(member(document, 'auth'))
  if (!isEndpointName(name) || transport === undefined || auth === undefined)
    return fail('malformed')
  if (capabilityName !== undefined && name !== capabilityName) return fail('name-mismatch')
  if (transport !== 'streamable-http') return fail('transport-unknown')
  if (!isAuthKind(auth)) return fail('auth-unknown')
  const scopes = scopesOf(member(document, 'scopes'))
  if (scopes === 'invalid') return fail('scopes-invalid')
  const defaults = defaultsOf(member(document, 'defaults'))
  if (defaults === 'invalid') return fail('defaults-invalid')
  const credential = credentialOf(member(document, 'credential'), auth)
  if (credential === 'invalid') return fail('credential-invalid')
  const gates = endpointGatesOf(member(document, 'gates'), SETTING_IDS)
  if (gates === 'invalid') return fail('gates-invalid')
  return succeed({
    name,
    transport: { kind: 'streamable-http' },
    auth,
    ...(scopes === undefined ? {} : { scopes }),
    ...(defaults === undefined ? {} : { defaults }),
    ...(credential === undefined ? {} : { credential }),
    ...(gates === undefined ? {} : { gates }),
  })
}

const PLACEMENT_MEMBERS = Object.keys(placementFields)
const PROTOCOL_HEADERS = ['accept', 'content-type']

function credentialOf(
  value: JsonValue | undefined,
  auth: AuthKind,
): CredentialPlacement | 'invalid' | undefined {
  if (value === undefined) return undefined
  if (auth !== 'static' || !isObject(value) || !hasOnly(value, PLACEMENT_MEMBERS)) return 'invalid'
  const read = readPlacement(
    Object.fromEntries(value.entries.map(entry => [entry.key, textOf(entry.value) ?? null])),
  )
  if (read.kind === 'refused') return 'invalid'
  const header = 'header' in read.placement ? read.placement.header.toLowerCase() : ''
  return PROTOCOL_HEADERS.includes(header) || header.startsWith('mcp-') ? 'invalid' : read.placement
}

function scopesOf(value: JsonValue | undefined): readonly string[] | 'invalid' | undefined {
  if (value === undefined) return undefined
  const items = itemsOf(value)
  if (items === undefined || items.length === 0 || items.length > MAX_SCOPES) return 'invalid'
  const tokens = items.flatMap(each => {
    const text = textOf(each)
    return text !== undefined && SCOPE_TOKEN.test(text) ? [text] : []
  })
  return tokens.length === items.length && new Set(tokens).size === tokens.length
    ? tokens
    : 'invalid'
}

function defaultsOf(value: JsonValue | undefined): EndpointDefaults | 'invalid' | undefined {
  if (value === undefined) return undefined
  if (!isObject(value) || !hasOnly(value, ['target'])) return 'invalid'
  const target = member(value, 'target')
  if (target === undefined) return {}
  const text = textOf(target)
  return isConnectionTarget(text) ? { target: text } : 'invalid'
}

const TARGET = 'setting:placement-identity:target'
const CREDENTIAL = 'setting:placement-identity:credential'
const CLIENT_ID = 'setting:placement-identity:client-id'
const CLIENT_SECRET = 'setting:placement-identity:client-secret'
const CONNECT_TIMEOUT = 'setting:preference:connect-timeout'
/** The setting by which the holder opens the actions of an endpoint to programs. */
export const PROGRAM_CALLS_SETTING = 'program-calls'
const PROGRAM_CALLS = `setting:preference:${PROGRAM_CALLS_SETTING}`

// Static and OAuth share one set of items, so a body that changes between them keeps what was set.
const CREDENTIALED = [CREDENTIAL, CLIENT_ID, CLIENT_SECRET]
const AUTH_DECLARATIONS = { none: [], static: CREDENTIALED, oauth: CREDENTIALED } as const

function declarationsOf(definition: EndpointDefinition): readonly string[] {
  return [TARGET, ...AUTH_DECLARATIONS[definition.auth], CONNECT_TIMEOUT, PROGRAM_CALLS]
}

const SCHEMA_LIMITS = {
  maxBytes: 20_000,
  maxDepth: 16,
  maxItems: 1_000,
  maxMembers: 32,
  maxStringLength: 1_000,
  maxNumberLength: 20,
} as const

const schemaRead = readBodyText(ENDPOINT_BODY_SCHEMA, SCHEMA_LIMITS)
if (schemaRead.kind !== 'ok') throw new TypeError('the MCP endpoint body schema is not JSON')
const schema: JsonValue = schemaRead.value

function definitionOf(
  body: unknown,
  context?: JudgeContext,
): Outcome<EndpointDefinition, EndpointBodyRejection | 'incomplete-reference'> {
  if (!isReadBody(body)) return fail('incomplete-reference')
  return parseEndpointBody(readSnapshot(body), context?.capabilityName)
}

function judge(body: unknown, context?: JudgeContext): Judgment {
  const parsed = definitionOf(body, context)
  return 'failure' in parsed ? refusal(parsed.failure) : { ok: true }
}

function judgedDefinition(body: unknown, context?: JudgeContext): EndpointDefinition {
  const parsed = definitionOf(body, context)
  if ('failure' in parsed)
    throw new TypeError(`MCP endpoint body failed judgment: ${parsed.failure}`)
  return parsed.ok
}

/** The gate every endpoint has; a body that divides its actions gives it more, each asked by default. The assembly names it. */
export const mcpEndpointGates = Object.freeze({
  category: 'mcp',
  ownerId: 'mcp.endpoint-gates',
  gates: Object.freeze([Object.freeze({ ...INVOKE_GATE, default: 'ask' as const })]),
  declared: Object.freeze({ default: 'ask' as const }),
})

type EndpointSettingDefinitions = NonNullable<
  Awaited<ReturnType<NonNullable<BodyContract['settings']>>>
>
type EndpointSettingItem = EndpointSettingDefinitions['items'][number]

const CONNECTION_GROUP = 'connection'
const USE_GROUP = 'use'
const NO_DEFAULT = { kind: 'absent' as const }

function settingItem(
  item: Pick<EndpointSettingItem, 'id' | 'category' | 'valueSchema' | 'sensitivity'> &
    Pick<EndpointSettingItem['presentation'], 'title' | 'description' | 'impact' | 'clear'> &
    Readonly<{ unit?: string }>,
): EndpointSettingItem {
  const { title, description, impact, clear, unit, ...rest } = item
  return {
    ...rest,
    groupId: CONNECTION_GROUP,
    presentation: {
      title,
      description,
      impact,
      clear,
      adoption: 'next-read',
      ...(unit === undefined ? {} : { unit }),
    },
    default: NO_DEFAULT,
    merge: 'override',
  }
}

const TARGET_ITEM = settingItem({
  id: 'target',
  category: 'placement-identity',
  title: '连接目标',
  description: '这个接入点的地址：https，或本机回环地址上的 http。',
  impact: '下一次连接按这个地址去连；没有设时连不上。',
  clear: '这一层不再提供地址。',
  valueSchema: { type: 'string', minLength: 1, maxLength: 2048 },
  sensitivity: 'ordinary',
})
const CREDENTIAL_ITEM = settingItem({
  id: 'credential',
  category: 'placement-identity',
  title: '凭据',
  description: '认证方式是 static 时，连接这个接入点出示的凭据；oauth 时不用它。',
  impact: '下一次连接带这份凭据；没有设时对端会拒绝。',
  clear: '这一层不再提供凭据。',
  valueSchema: { type: 'string', minLength: 1 },
  sensitivity: 'secret',
})
const CLIENT_ID_ITEM = settingItem({
  id: 'client-id',
  category: 'placement-identity',
  title: '客户端标识',
  description: '认证方式是 oauth 时，在对方授权服务器那里登记的应用的客户端标识；不填时自动登记。',
  impact: '下一次点「连接」时用这个标识；没有设时按对方支持的方式自动登记。',
  clear: '这一层不再提供客户端标识。',
  valueSchema: { type: 'string', minLength: 1, maxLength: 2048 },
  sensitivity: 'ordinary',
})
const CLIENT_SECRET_ITEM = settingItem({
  id: 'client-secret',
  category: 'placement-identity',
  title: '客户端密钥',
  description: '认证方式是 oauth 时，登记的应用带的客户端密钥；公开客户端不填。',
  impact: '换令牌与续期时用这份密钥向授权服务器证明身份。',
  clear: '这一层不再提供客户端密钥。',
  valueSchema: { type: 'string', minLength: 1 },
  sensitivity: 'secret',
})
const CONNECT_TIMEOUT_ITEM = settingItem({
  id: 'connect-timeout',
  category: 'preference',
  title: '连接超时',
  description: '建立连接最多等多久。',
  impact: '下一次连接等这么久；没有设时连不上。',
  clear: '这一层不再提供连接超时。',
  unit: '毫秒',
  valueSchema: { type: 'integer', minimum: 1 },
  sensitivity: 'ordinary',
})
const PROGRAM_CALLS_ITEM: EndpointSettingItem = {
  ...settingItem({
    id: PROGRAM_CALLS_SETTING,
    category: 'preference',
    title: '程序调用',
    description: '这个接入点的动作许不许被 agent 写的程序调用。',
    impact: '开启后，agent 写的程序可以直接调用这个接入点的动作；每次调用仍各自过放行判断。',
    clear: '这一层不再表态；各层都没有设时不许。',
    valueSchema: { type: 'boolean' },
    sensitivity: 'ordinary',
  }),
  groupId: USE_GROUP,
  default: { kind: 'value', value: false },
}

const SETTING_IDS = [
  TARGET_ITEM,
  CREDENTIAL_ITEM,
  CLIENT_ID_ITEM,
  CLIENT_SECRET_ITEM,
  CONNECT_TIMEOUT_ITEM,
  PROGRAM_CALLS_ITEM,
].map(item => item.id)
const CREDENTIALED_ITEMS = [CREDENTIAL_ITEM, CLIENT_ID_ITEM, CLIENT_SECRET_ITEM]
const AUTH_ITEMS = { none: [], static: CREDENTIALED_ITEMS, oauth: CREDENTIALED_ITEMS } as const

// The version is the digest of the content: a new body that keeps the same settings keeps the values set.
function settingsOf(definition: EndpointDefinition): EndpointSettingDefinitions {
  const content = settingsContentOf(definition)
  return { ...content, version: digestBytes(new TextEncoder().encode(JSON.stringify(content))) }
}

function settingsContentOf(
  definition: EndpointDefinition,
): Omit<EndpointSettingDefinitions, 'version'> {
  return {
    providerId: mcpEndpointGates.ownerId,
    definitionId: definition.name,
    groups: [
      {
        id: CONNECTION_GROUP,
        parentId: null,
        title: '连接',
        description: `怎样连到接入点 ${definition.name}。`,
        order: 0,
      },
      {
        id: USE_GROUP,
        parentId: null,
        title: '使用',
        description: `agent 可以怎样用接入点 ${definition.name} 的动作。`,
        order: 1,
      },
    ],
    items: [TARGET_ITEM, ...AUTH_ITEMS[definition.auth], CONNECT_TIMEOUT_ITEM, PROGRAM_CALLS_ITEM],
  }
}

/** What one endpoint looks like: the address and the key are its settings, not what an author writes here. */
const bodyShape: Shape = {
  kind: 'object',
  says: 'one MCP endpoint',
  fields: {
    name: {
      shape: {
        kind: 'pattern',
        pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
        says: 'lower-case words joined by -',
      },
    },
    transport: { shape: { kind: 'literal', values: ['streamable-http'] } },
    auth: { shape: { kind: 'literal', values: ['none', 'static', 'oauth'] } },
    scopes: { shape: { kind: 'array', item: { kind: 'text' }, nonempty: true }, optional: true },
    defaults: {
      optional: true,
      says: 'the address used while no layer has set one',
      shape: { kind: 'object', fields: { target: { shape: { kind: 'text' }, optional: true } } },
    },
    credential: {
      optional: true,
      says: 'auth static alone: where the server reads the key, when it is not Authorization: Bearer <key>',
      shape: { kind: 'object', fields: placementFields },
    },
    gates: {
      optional: true,
      says: 'permissions for some of its actions apart from the others; without it one permission is for all',
      shape: endpointGatesShape,
    },
  },
}

export const gatesOfEndpointBody = (body: unknown): readonly GovernedGate[] =>
  governedGatesOf(judgedDefinition(body))

export function mcpEndpointBodyContract(): SyncBodyContract {
  return {
    category: 'mcp',
    schema,
    shape: bodyShape,
    judge,
    deriveDeclarations(body, context) {
      return { entries: declarationsOf(judgedDefinition(body, context)) }
    },
    settings(body, context) {
      return settingsOf(judgedDefinition(body, context))
    },
    references(body, context) {
      judgedDefinition(body, context)
      return []
    },
  }
}
