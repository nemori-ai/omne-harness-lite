import { GUEST_FORMS_POINT, type GuestForm } from '@omne-harness/plugin-host-local'
import type { PluginData } from '@omne-harness/plugin-storage-sql'
import type {
  ContextBlockKey,
  StaticBlock,
  SuppliedBlockDescriptor,
  SupplyAnswer,
} from '@omne-harness/runtime-context-contract'
import {
  TENANT_BLOCKS_EXAMPLE,
  TENANT_BLOCKS_POINT,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import {
  SESSION_BLOCK_BYTES,
  SESSION_CONTEXT_BLOCKS_EXAMPLE,
  SESSION_CONTEXT_BLOCKS_POINT,
  SESSION_CONTEXT_BLOCKS_TRIAL,
  type SessionContextBlock,
} from '@omne-harness/session-cordis-contract/cordis'
import { lineOf } from '@omne-harness/session-contract'
import type { JsonValue } from '@omne-harness/sql-contract'
import { tenantText } from '../../entry/tenant-scope.ts'
import { workKey, type KeptBlock } from './work-key.ts'

/** What a plugin keeps under a key, as a block supplies it: bytes are no value. */
export type ValueRead = (
  tenant: string,
  plugin: string,
  key: string,
) => Promise<SupplyAnswer<JsonValue>>

export function valueRead(data: Pick<PluginData, 'get'>): ValueRead {
  return async (tenant, plugin, key) => {
    const answer = await data.get(tenant, plugin, key).catch(() => ({ unavailable: 'threw' }))
    if ('ok' in answer) return answer.ok.found ? { kind: 'value', value: answer.ok.value } : NONE
    if ('refused' in answer) return NONE
    return 'unknown' in answer ? { kind: 'unknown' } : { kind: 'unavailable' }
  }
}

const NONE = { kind: 'none' } as const
const ANY: SuppliedBlockDescriptor<ContextBlockKey, unknown>['schema'] = {
  '~standard': { version: 1, vendor: 'plugin', validate: value => ({ value }) },
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function pluginBlock(
  key: ContextBlockKey,
  plugin: string,
  from: string,
  read: ValueRead,
): StaticBlock {
  const declaration = {
    key,
    kind: 'supplied',
    schema: ANY,
    consumers: ['coordinator', 'tool', 'extension'],
    required: true,
    disclosure: 'plain',
    carriesPrevious: false,
    volatility: 'per-read',
    recovery: 'reread',
  } as const
  return { declaration, supply: ({ tenant }) => read(tenantText(tenant), plugin, from) }
}

function nameUnder(plugin: string, key: string): string {
  const name = key.startsWith(`${plugin}.`) ? key.slice(plugin.length + 1) : ''
  if (name === '')
    throw new TypeError(
      `the key of a block of a plugin starts with the plugin's name and a dot: ${plugin}.<name>`,
    )
  return name
}

function dataBlock(
  given: Readonly<Record<string, unknown>>,
  key: string,
  plugin: string,
  read: ValueRead,
): unknown {
  if (given['key'] !== undefined && given['key'] !== key)
    throw new TypeError(`the key of the block is not the key of its member ${JSON.stringify(key)}`)
  const name = nameUnder(plugin, key)
  if (given['summary'] !== undefined && typeof given['summary'] !== 'string')
    throw new TypeError('summary is one sentence of what the block holds')
  const { from } = given
  if (typeof from !== 'string' || from === '')
    throw new TypeError('from is the key in the port storage whose value the block holds')
  return { kind: 'block', block: pluginBlock(`${plugin}.${name}`, plugin, from, read) }
}

/** A block the code of a plugin gives is checked by the host's schema: the code's own runs in its domain, never synchronously. */
function hostSchema(given: Readonly<Record<string, unknown>>): unknown {
  const block = given['block'] as Readonly<Record<string, unknown>>
  const declaration = block['declaration']
  if (!isRecord(declaration)) return given
  return {
    ...given,
    block: {
      ...block,
      declaration: {
        ...declaration,
        schema: ANY,
        ...(declaration['parameterSchema'] === undefined ? {} : { parameterSchema: ANY }),
      },
    },
  }
}

function hostNeed(given: Readonly<Record<string, unknown>>): unknown {
  const binding = given['binding']
  if (!isRecord(binding)) return given
  const need = binding['need']
  if (!isRecord(need) || need['shape'] === undefined) return given
  return { ...given, binding: { ...binding, need: { ...need, shape: ANY } } }
}

/** A block from data reads the plugin's own storage at each read; what code gives back is held as the generic way holds it. */
export function tenantBlockForm(read: ValueRead): GuestForm {
  return (given, { key, plugin }) => {
    if (isRecord(given) && 'from' in given && !('kind' in given))
      return dataBlock(given, key, plugin, read)
    if (isRecord(given) && given['kind'] === 'block' && isRecord(given['block']))
      return hostSchema(given)
    if (isRecord(given) && given['kind'] === 'need') return hostNeed(given)
    if (isRecord(given) && typeof given['kind'] === 'string') return given
    throw new TypeError(
      'what was given is neither data { summary, from } nor an item of the point, which asks for kind',
    )
  }
}

export const BLOCKS_GIVES =
  '{ kind: "block", block } or { kind: "need", binding }, as the member to copy shows. Or, with no code, a member of data: {"point":"runtime-context.tenant-blocks","key":"<plugin>.<name>","data":{"summary":"<one sentence>","from":"<a key of port storage>"}}. Its key starts with the name of your plugin and a dot; its value is what your plugin keeps under from, read at each read; while nothing is kept there it is missing.'

export const blockFormEntry = (read: ValueRead) => ({
  point: GUEST_FORMS_POINT,
  key: TENANT_BLOCKS_POINT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${TENANT_BLOCKS_POINT}@plugin-storage`,
  item: {
    form: tenantBlockForm(read),
    gives: BLOCKS_GIVES,
    example: TENANT_BLOCKS_EXAMPLE,
    trial: 'Publish it, then start a run: the block is in the context the request is built from.',
  },
})

/** What a plugin has every session told costs each of them its length. */
const SAYS_CHARACTERS = 500

/** A block the model of a session is kept told: where the plugin keeps its value for each session, or words that are the same for all. */
export function sessionBlockForm(read: ValueRead): GuestForm {
  return (given, { key, plugin }): SessionContextBlock & Partial<Pick<KeptBlock, 'from'>> => {
    const fields = isRecord(given) ? Object.keys(given) : []
    if (!isRecord(given) || fields.length !== 1 || !['from', 'says'].includes(fields[0]!))
      throw new TypeError(
        'this point takes data { from } or { says }, and no code: it is read before each step of every session, so the code of the plugin keeps the value in the port storage when it changes',
      )
    nameUnder(plugin, key)
    const { from, says } = given
    if (fields[0] === 'says') {
      if (typeof says !== 'string' || says.trim() === '' || says.length > SAYS_CHARACTERS)
        throw new TypeError(`says is a text of 1 to ${SAYS_CHARACTERS} characters`)
      return { read: async () => says }
    }
    if (typeof from !== 'string' || from === '')
      throw new TypeError(
        'from is the first part of the key in the port storage, before /<session>',
      )
    return {
      from,
      async read({ tenant, session }, work) {
        const key = workKey(from, lineOf({ ...work, session }))
        const answer = await read(tenantText(tenant), plugin, key)
        if (answer.kind === 'value') return answer.value
        return answer.kind === 'none' ? null : undefined
      },
    }
  }
}

export const SESSION_BLOCK_GIVES = `data { from: "<text>" } or { says: "<text>" }, and no code. The key of the member starts with the name of your plugin and a dot. says is told to every session of the tenant as it stands, at most ${SAYS_CHARACTERS} characters: use it when the agent would not know that your plugin has something for a request, say in one or two sentences for which requests and which Skill or tool to go to, and leave how to do it to the Skill. With from, the value for a session is what your plugin keeps in the port storage under <from>/<session>, <session> being the session your command, tool or protocol is called for: put it there when it changes, delete it when there is none. A session that goes on with the work of another has the value of that one: either session names the same key, and list gives it with the first session of the work. The host reads it before each step and tells the model: in full the first time and after a compaction, and otherwise only when it changed. At most ${SESSION_BLOCK_BYTES} bytes of JSON; over that, or while the storage cannot answer, the model is told that it cannot be read.`

export const sessionBlockFormEntry = (read: ValueRead) => ({
  point: GUEST_FORMS_POINT,
  key: SESSION_CONTEXT_BLOCKS_POINT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${SESSION_CONTEXT_BLOCKS_POINT}@plugin-storage`,
  item: {
    form: sessionBlockForm(read),
    gives: SESSION_BLOCK_GIVES,
    example: SESSION_CONTEXT_BLOCKS_EXAMPLE,
    trial: SESSION_CONTEXT_BLOCKS_TRIAL,
  },
})
