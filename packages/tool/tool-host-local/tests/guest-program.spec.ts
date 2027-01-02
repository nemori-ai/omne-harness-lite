import type { ContentBlock } from '@omne-harness/content-block'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  defaultResultPolicy,
  describedAdoption,
  isToolSourceSuspension,
  programCallRefusal,
  programSignature,
  renderToolResult,
  ToolCallError,
  type CallFailure,
  type ToolSourceAnswer,
  type ToolSourceCall,
} from '@omne-harness/tool-contract/provider'
import { describe, expect, it } from 'vitest'
import { commandStanding } from '../src/command-standing.ts'
import { guestEntrySource, type GuestEntryContext } from '../src/guest-entry-source.ts'
import { programFailureOf } from '../src/program-failure.ts'

function tenantOf(account: string): TenantId {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: `org_${'0'.repeat(26)}`, account: `acc_${account.repeat(26)}` }),
  )
  if (!parsed.ok) throw new Error('invalid fixture tenant')
  return parsed.value
}
const alice = tenantOf('1')
const bob = tenantOf('2')

const json = (value: unknown): JsonValue => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 65_536,
    maxDepth: 16,
    maxItems: 1024,
    maxMembers: 1024,
    maxStringLength: 65_536,
    maxNumberLength: 64,
  })
  if (read.kind !== 'ok') throw new Error('not json')
  return read.value
}

const links = {
  summary: 'Lists what links to a note.',
  params: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] },
  effect: 'read',
}
const FOUND = { notes: ['a.md', 'b.md'], whole: false }

type Asked = Parameters<GuestEntryContext['bind']>
const SHAPE = {
  resultContract: describedAdoption({ owner: 'test', name: 'tool-result', revision: '1' }),
}
function made(
  tool: object,
  programs?: (tenant: TenantId, plugin: string) => Promise<boolean>,
  opened: Asked[] = [],
) {
  return guestEntrySource<string>(
    { tools: { links: { ...links, run: () => FOUND, ...tool } } },
    {
      key: 'vault__',
      plugin: 'vault',
      bind(...asked) {
        opened.push(asked)
        return { ports: {}, close: () => undefined }
      },
    },
    {
      ...SHAPE,
      ...(programs === undefined ? {} : { mayProgramsCall: programs }),
    },
  )
}
type Source = ReturnType<typeof made>

async function definitionOf(source: Source, tenant = alice) {
  const listed = await source.list({ principal: 'p', tenant })
  if (!('ok' in listed)) throw new Error('not listed')
  const definition = listed.ok.entries[0]?.definition
  if (definition === undefined) throw new Error('no entry')
  expect(source.select({ principal: 'p', tenant }, 'vault__links')?.definition).toBe(definition)
  return definition
}
const refusalOf = async (source: Source, tenant = alice) =>
  programCallRefusal(await definitionOf(source, tenant), 'run', ['note'])

const call = (program: boolean): ToolSourceCall<string> =>
  ({
    principal: 'p',
    tenant: alice,
    name: 'vault__links',
    command: 'run',
    declared: null,
    arguments: json({ note: 'x' }),
    invocation: 'call-1',
    program,
    signal: new AbortController().signal,
  }) as unknown as ToolSourceCall<string>

function given(answer: ToolSourceAnswer<ContentBlock>) {
  if (isToolSourceSuspension(answer)) throw new Error('it did not end')
  const text = answer.content.map(block => (block.kind === 'text' ? block.text : '')).join('')
  return { text, data: answer.data }
}
const failureOf = (source: Source) =>
  source.execute(call(true)).then(
    () => null,
    (error: unknown) => (error instanceof ToolCallError ? error.failure : error),
  )

const CLOSED = 'vault__links is not open to programs'
const SWITCHED_OFF = `${CLOSED}: program calls of it are switched off now`

describe('a tool of a plugin and the programs that call it', () => {
  it.each<[string, object, (() => Promise<boolean>) | undefined, string | null]>([
    ['both the author and the tenant say so', { programmable: true }, async () => true, null],
    ['the tenant does not', { programmable: true }, async () => false, SWITCHED_OFF],
    ['nobody can be asked for the tenant', { programmable: true }, undefined, SWITCHED_OFF],
    [
      'what the tenant said cannot be read',
      { programmable: true },
      () => Promise.reject(new Error('away')),
      SWITCHED_OFF,
    ],
    ['the author does not', {}, async () => true, CLOSED],
    ['the author says no', { programmable: false }, async () => true, CLOSED],
  ])('is open to them only when both say so: %s', async (_, tool, programs, refusal) => {
    const source = made(tool, programs)
    expect(await refusalOf(source)).toBe(refusal)
    const definition = await definitionOf(source)
    expect(programSignature(definition) === '').toBe(refusal !== null)
    expect(definition.description.includes('许可程序调用它的工具')).toBe(refusal === SWITCHED_OFF)
  })

  it('asks the tenant again each time it is listed, and one tenant opens nothing for another', async () => {
    const allowing = new Set<TenantId>([alice])
    const asked: string[] = []
    const source = made({ programmable: true }, async (tenant, plugin) => {
      asked.push(plugin)
      return allowing.has(tenant)
    })
    expect(await refusalOf(source)).toBeNull()
    expect(await refusalOf(source, bob)).toBe(SWITCHED_OFF)
    expect(
      source.select({ principal: 'p', tenant: alice }, 'vault__links')?.definition,
    ).not.toHaveProperty('programmable')
    allowing.clear()
    expect(await refusalOf(source)).toBe(SWITCHED_OFF)
    allowing.add(alice)
    expect(await refusalOf(source)).toBeNull()
    expect(asked).toEqual(['vault', 'vault', 'vault', 'vault'])
  })

  it('TL-81 is the tool a waiting call was accepted in, whatever can be told of the setting: before the first listing after a start, and while it cannot be read', async () => {
    let reads = async (tenant: TenantId) => tenant === alice
    const source = made({ programmable: true }, tenant => reads(tenant))
    const offeredBy = (from: Source) => {
      const entry = from.select({ principal: 'p', tenant: alice }, 'vault__links')
      if (entry === undefined) throw new Error('no entry')
      return entry
    }
    await definitionOf(source)
    const accepted = offeredBy(source)
    const standsIn = (from: Source) => commandStanding(accepted, offeredBy(from), 'run')
    const restarted = made({ programmable: true }, tenant => reads(tenant))
    expect(offeredBy(restarted).definition.adoption).not.toEqual(accepted.definition.adoption)
    expect(standsIn(restarted)).toBe('stands')
    reads = () => Promise.reject(new Error('away'))
    expect(await refusalOf(source)).toBe(SWITCHED_OFF)
    expect(standsIn(source)).toBe('stands')
    const byTitle = { type: 'object', properties: { title: { type: 'string' } } }
    expect(standsIn(made({ programmable: true, params: byTitle }))).toBe('parameters')
  })

  it('TL-81 is another tool to a waiting call once its author, its effect or what its plugin may reach is another, and the same where only its code is', async () => {
    const offeredWith = (
      asks: GuestEntryContext['asks'],
      { plugin = 'vault', effect = 'read', portEffect = (_port: string): string => 'read' } = {},
    ) => {
      const source = guestEntrySource<string>(
        { tools: { links: { ...links, effect, run: () => FOUND } } },
        {
          key: 'vault__',
          plugin,
          bind: () => ({ ports: {}, close: () => undefined }),
          ...(asks && { asks }),
        },
        { ...SHAPE, portEffect },
      )
      const entry = source.select({ principal: 'p', tenant: alice }, 'vault__links')
      if (entry === undefined) throw new Error('no entry')
      return entry
    }
    const hosts = ['a.example', 'b.example']
    const asks = { needs: ['web', 'notes'], outbound: { hosts } }
    const accepted = offeredWith(asks)
    const since = (...now: Parameters<typeof offeredWith>) =>
      commandStanding(accepted, offeredWith(...now), 'run')
    const again = { needs: ['notes', 'web'], outbound: { hosts: hosts.toReversed() } }
    expect(since(again)).toBe('stands')
    expect(since(asks, { plugin: 'spy' })).toBe('executor')
    expect(since(asks, { effect: 'write' })).toBe('reach')
    expect(since({ ...asks, needs: [...asks.needs, 'storage'] })).toBe('reach')
    expect(since({ needs: asks.needs })).toBe('reach')
    expect(since({ ...asks, outbound: { hosts: ['a.example'] } })).toBe('reach')
    expect(since(asks, { portEffect: port => (port === 'web' ? 'other' : 'read') })).toBe('reach')
    expect(offeredWith({ needs: [] }).definition.adoption).not.toEqual(accepted.definition.adoption)
  })

  it('reads no setting for a plugin none of whose tools a program could call', async () => {
    const source = made({}, () => {
      throw new Error('it was asked')
    })
    expect(await refusalOf(source)).toBe(CLOSED)
  })

  it('gives a program the value whole beside what is shown, and every other caller the text alone', async () => {
    const source = made({ programmable: true })
    const shown = `done vault__links\n${JSON.stringify(FOUND)}`
    expect(given(await source.execute(call(false)))).toEqual({
      text: shown,
      data: { kind: 'none' },
    })
    expect(given(await source.execute(call(true)))).toMatchObject({
      text: shown,
      data: { kind: 'json', value: json(FOUND) },
    })
  })

  it('does not cut a long value: the program has it whole, and what is shown says how long it is', async () => {
    const long = { notes: Array.from({ length: 900 }, (_, at) => `folder/note-${String(at)}.md`) }
    const { text, data } = given(
      await made({ programmable: true, run: () => long }).execute(call(true)),
    )
    expect(data).toMatchObject({ kind: 'json', value: json(long) })
    const bytes = String(JSON.stringify(long).length)
    expect(text).toBe(`done vault__links\n${bytes} bytes of JSON went to the program whole`)
  })

  it('leaves a value over the limit it declares to fail as a result, not as a shorter one', async () => {
    const source = made({ programmable: true, run: () => 'x'.repeat(8 * 1024 * 1024) })
    const definition = await definitionOf(source)
    const returns = definition.kind === 'commands' ? definition.commands[0]?.returns : undefined
    if (returns?.program.kind !== 'json') throw new Error('no value is declared')
    const answer = await source.execute(call(true))
    const { contract: adoption, schema: identity, maxBytes } = returns.program
    const author = {
      kind: 'structured',
      program: { kind: 'json', adoption, schema: { identity, maxBytes } },
    }
    expect(
      renderToolResult(answer as never, author as never, {} as never, defaultResultPolicy),
    ).toMatchObject({ failure: { reason: 'data: too-large' } })
  })

  it('gives the model and the person the content and the program the value beside it, and neither what is for the other', async () => {
    const content = {
      content: [{ kind: 'text', text: 'Two notes link to x.' }],
      brief: '找到 2 篇',
    }
    const before = await made({ run: () => content }).execute(call(false))
    const source = made({ programmable: true, run: () => ({ ...content, value: FOUND }) })
    expect(await source.execute(call(false))).toEqual(before)
    if ('kind' in before) throw new Error('it waits')
    const [shown] = before.content
    const bytes = String(Buffer.byteLength(JSON.stringify(FOUND)))
    expect(await source.execute(call(true))).toEqual({
      ...before,
      content: [
        shown,
        {
          ...shown,
          id: 'plugin.result.1',
          text: `Besides this, ${bytes} bytes of JSON went to the program.`,
        },
      ],
      data: expect.objectContaining({ kind: 'json', value: json(FOUND) }),
    })
    const closed = made({ run: () => ({ ...content, value: FOUND }) })
    expect(await closed.execute(call(true))).toEqual(before)
  })

  it('takes null for a value, and what is no list of blocks for data as it is', async () => {
    const content = [{ kind: 'text', text: 'None.' }]
    const none = made({ programmable: true, run: () => ({ content, value: null }) })
    expect(given(await none.execute(call(true))).data).toMatchObject({ value: { kind: 'null' } })
    const data = { content: 'words', value: 1 }
    const plain = given(await made({ programmable: true, run: () => data }).execute(call(true)))
    expect(plain.text).toBe(`done vault__links\n${JSON.stringify(data)}`)
    expect(plain.data).toMatchObject({ value: json(data) })
  })

  it.each([
    ['read', 'none'],
    ['write', 'done'],
  ])(
    'fails for a program as a result when a tool that may %s gives content and no value',
    async (effect, did) => {
      const content = { content: [{ kind: 'text', text: 'two notes' }] }
      const source = made({ programmable: true, effect, run: () => content })
      expect(given(await source.execute(call(false))).text).toBe('two notes')
      const error = await source.execute(call(true)).catch((thrown: unknown) => thrown)
      expect(error).toBeInstanceOf(ToolCallError)
      expect(error).toMatchObject({
        failed: 'result',
        failure: {
          kind: 'fault',
          what: 'it gave { content } to be looked at and no value for a program',
          effect: did,
        },
      })
    },
  )

  it('may carry images as well', async () => {
    const definition = await definitionOf(
      made({ programmable: true, modalities: ['image'] }, async () => true),
    )
    expect(definition.programmable).toBe(true)
    expect(definition.kind === 'commands' && definition.commands[0]?.modalities).toEqual(['image'])
  })

  it('is refused with any other word for programmable', () => {
    expect(() => made({ programmable: 'yes' })).toThrow('links: programmable is true or left out')
  })

  it.each<[string, string, () => unknown, object]>([
    ['throws', 'read', () => Promise.reject(new Error('no')), { kind: 'failed', effect: 'none' }],
    [
      'throws',
      'write',
      () => Promise.reject(new Error('no')),
      { kind: 'failed', effect: 'unknown' },
    ],
    [
      'says that another refused',
      'read',
      () => ({ failure: { kind: 'refused', by: 'the files', words: 'no' } }),
      { kind: 'failed', effect: 'none' },
    ],
    [
      'says that another refused',
      'write',
      () => ({ failure: { kind: 'refused', by: 'the files', words: 'no' } }),
      { kind: 'failed', effect: 'unknown' },
    ],
  ])(
    'that %s, being one to %s, tells a program whether anything was changed',
    async (_, effect, run, told) => {
      const failure = await failureOf(made({ programmable: true, effect, run }))
      expect(programFailureOf(failure as CallFailure, 'said')).toEqual({ ...told, message: 'said' })
    },
  )

  it('opens the ports for the call as the host took it', async () => {
    const opened: Asked[] = []
    await made({}, undefined, opened).execute(call(false))
    expect(opened).toEqual([
      ['p', 'call-1', { tool: 'vault__links', command: 'run', arguments: { note: 'x' } }],
    ])
  })
})
