import { tenantCodec } from '@omne-harness/legal-identity'
import type { GuestContext } from '@omne-harness/plugin-host-local'
import type { DataAnswer, PluginData } from '@omne-harness/plugin-storage-sql'
import type { StaticBlock, SupplyAnswer } from '@omne-harness/runtime-context-contract'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import type { WorkSnapshot, SessionLineId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  sessionBlockForm,
  tenantBlockForm,
  valueRead,
  type ValueRead,
} from '../../../src/rows/plugin-storage/block-form.ts'

const TENANT = tenantCodec.parse(
  JSON.stringify({
    organization: 'org_0123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  }),
)
if (!TENANT.ok) throw new Error('invalid test identity')
const tenant = TENANT.value
const text = tenantCodec.encode(tenant)
if (!text.ok) throw new Error('the tenant has no text')

const NONE = { kind: 'none' } as const
const context = (key: string): GuestContext => ({
  key,
  plugin: 'remember',
  bind: () => ({ ports: {}, close: () => undefined }),
})

function made(
  given: unknown,
  key = 'remember.note',
  read: ValueRead = async () => ({ kind: 'none' }),
) {
  return tenantBlockForm(read)(given, context(key))
}
function refusal(given: unknown, key?: string): string {
  try {
    made(given, key)
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('the form took it')
}

const WORK = { residents: [], creation: {} as WorkSnapshot['creation'] }

describe('the guest form of runtime-context.tenant-blocks (C21)', () => {
  it('makes data { summary, from } a required block read at each read from the plugin that placed it', async () => {
    const asked: unknown[] = []
    const read: ValueRead = async (...where) => (asked.push(where), { kind: 'value', value: 'tea' })
    const item = made({ summary: 'What to remember.', from: 'note' }, 'remember.note', read) as {
      kind: string
      block: StaticBlock
    }
    expect(item.kind).toBe('block')
    expect(item.block.declaration).toMatchObject({
      key: 'remember.note',
      kind: 'supplied',
      required: true,
      volatility: 'per-read',
      consumers: ['coordinator', 'tool', 'extension'],
    })
    const scope = { ref: 'probe' } as never
    expect(await item.block.supply({ scope, tenant, principal: null })).toEqual({
      kind: 'value',
      value: 'tea',
    })
    expect(asked).toEqual([[text.value, 'remember', 'note']])
  })

  it('takes the key in the data when it is the key of the member', () => {
    expect(made({ key: 'remember.note', summary: 's', from: 'note' })).toMatchObject({
      kind: 'block',
    })
  })

  it.each([
    [
      'a key that is not its own name and a dot',
      { summary: 's', from: 'note' },
      'notes.count',
      "the key of a block of a plugin starts with the plugin's name and a dot: remember.<name>",
    ],
    [
      'its name and a dot alone',
      { summary: 's', from: 'note' },
      'remember.',
      "the key of a block of a plugin starts with the plugin's name and a dot: remember.<name>",
    ],
    [
      'a key in the data that is not the member key',
      { key: 'remember.other', summary: 's', from: 'note' },
      'remember.note',
      'the key of the block is not the key of its member "remember.note"',
    ],
    [
      'a from that is no key',
      { summary: 's', from: '' },
      'remember.note',
      'from is the key in the port storage whose value the block holds',
    ],
    [
      'a summary that is no sentence',
      { summary: 3, from: 'note' },
      'remember.note',
      'summary is one sentence of what the block holds',
    ],
    [
      'neither data with from nor an item with a kind',
      { summary: 's' },
      'remember.note',
      'what was given is neither data { summary, from } nor an item of the point, which asks for kind',
    ],
    [
      'something that is no record',
      'note',
      'remember.note',
      'what was given is neither data { summary, from } nor an item of the point, which asks for kind',
    ],
  ])('refuses %s, saying why', (_name, given, key, reason) => {
    expect(refusal(given, key)).toBe(reason)
  })

  it('holds what code gives back with a kind as it is, but a block keeps the schema of the host: the code of a plugin answers later', () => {
    const supply = () => 3
    const schema = {
      '~standard': { version: 1, vendor: 'guest', validate: async (_value: unknown) => ({}) },
    }
    const block = { kind: 'block', block: { declaration: { key: 'notes.count', schema }, supply } }
    const need = { kind: 'need', binding: { key: 'notes.count', need: { name: 'n' } } }
    const held = made(block, 'notes.count') as typeof block
    expect(held.block.supply).toBe(supply)
    expect(held.block.declaration.key).toBe('notes.count')
    expect(held.block.declaration.schema).not.toBe(schema)
    expect(held.block.declaration.schema['~standard'].validate({ any: 'value' })).toEqual({
      value: { any: 'value' },
    })
    expect(made(need, 'notes.count')).toBe(need)
    const shapedNeed = {
      kind: 'need',
      binding: { key: 'notes.count', need: { name: 'n', shape: schema } },
    }
    const heldNeed = made(shapedNeed, 'notes.count') as typeof shapedNeed
    expect(heldNeed.binding.need.shape).not.toBe(schema)
    expect(heldNeed.binding.need.shape['~standard'].validate('ok')).toEqual({ value: 'ok' })
  })
})

describe('the guest form of session.context-blocks (SE-58)', () => {
  const formed = (given: unknown, key = 'remember.focus', read: ValueRead = async () => NONE) =>
    sessionBlockForm(read)(given, context(key)) as SessionContextBlock
  const access = { principal: null, tenant, session: 'ses-1' as never }

  it('reads what the plugin keeps for the session that asks, and tells none from not readable', async () => {
    const asked: unknown[] = []
    let answer: SupplyAnswer<string> = { kind: 'value', value: 'tea' }
    const block = formed({ from: 'focus' }, 'remember.focus', async (...where) => {
      asked.push(where)
      return answer
    })
    expect(await block.read(access, WORK)).toBe('tea')
    expect(asked).toEqual([[text.value, 'remember', 'focus/ses-1']])
    answer = NONE
    expect(await block.read(access, WORK)).toBeNull()
    for (const kind of ['unavailable', 'unknown'] as const) {
      answer = { kind }
      expect(await block.read(access, WORK)).toBeUndefined()
    }
  })

  it('reads one key for every session of a line of work, the one its line names', async () => {
    const asked: unknown[] = []
    const block = formed({ from: 'focus' }, 'remember.focus', async (_tenant, _plugin, key) => {
      asked.push(key)
      return NONE
    })
    const line = 'ses-1' as SessionLineId
    await block.read({ ...access, session: 'ses-2' as never }, { ...WORK, line })
    await block.read({ ...access, session: 'ses-3' as never }, { ...WORK, line })
    expect(asked).toEqual(['focus/ses-1', 'focus/ses-1'])
  })

  it('tells every session the same words when the member says them itself, and asks the storage nothing', async () => {
    const read: ValueRead = async () => {
      throw new Error('asked')
    }
    const says = 'Notes are kept here: search them before the web.'
    const block = formed({ says }, 'remember.about', read)
    expect(Object.keys(block)).toEqual(['read'])
    for (const session of ['ses-1', 'ses-2'])
      expect(await block.read({ ...access, session: session as never }, WORK)).toBe(says)
    expect(() => formed({ says: '词'.repeat(500) })).not.toThrow()
  })

  it.each([
    ['words that are none', { says: ' ' }, 'remember.focus', /1 to 500 characters/u],
    ['words that are no text', { says: 1 }, 'remember.focus', /1 to 500 characters/u],
    ['too many words', { says: 'a'.repeat(501) }, 'remember.focus', /1 to 500 characters/u],
    ['both at once', { says: 'a', from: 'b' }, 'remember.focus', /or \{ says \}, and no code/u],
    ['nothing', {}, 'remember.focus', /or \{ says \}, and no code/u],
    ['words under a key of another', { says: 'a' }, 'notes.focus', /starts with the plugin's/u],
    [
      'code',
      { read: () => 1 },
      'remember.focus',
      /takes data \{ from \} or \{ says \}, and no code/u,
    ],
    ['a field it does not know', { from: 'a', summary: 's' }, 'remember.focus', /and no code/u],
    ['a from that is no key', { from: '' }, 'remember.focus', /before \/<session>/u],
    ['a key of another', { from: 'a' }, 'notes.focus', /starts with the plugin's name and a dot/u],
  ])('refuses %s, saying why', (_name, given, key, reason) => {
    expect(() => formed(given, key)).toThrow(reason)
  })
})

const answered = (
  answer: DataAnswer<never> | Readonly<{ ok: unknown }>,
): Pick<PluginData, 'get'> => ({
  get: async () => answer as never,
})

describe('what a plugin keeps under a key, as its block supplies it', () => {
  it.each([
    ['a value', { ok: { found: true, value: { n: 1 } } }, { kind: 'value', value: { n: 1 } }],
    ['nothing kept', { ok: { found: false } }, { kind: 'none' }],
    ['bytes', { refused: 'is-bytes' }, { kind: 'none' }],
    ['a storage that cannot answer', { unavailable: 'down' }, { kind: 'unavailable' }],
    ['an answer not known', { unknown: true }, { kind: 'unknown' }],
  ] as const)('%s', async (_name, answer, supplied) => {
    expect(await valueRead(answered(answer as never))('t', 'remember', 'note')).toEqual(supplied)
  })

  it('a read that throws is unavailable', async () => {
    const data = { get: () => Promise.reject(new Error('gone')) }
    expect(await valueRead(data)('t', 'remember', 'note')).toEqual({ kind: 'unavailable' })
  })
})
