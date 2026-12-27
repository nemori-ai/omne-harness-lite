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
  type ToolSourceAnswer,
  type ToolSourceCall,
} from '@omne-harness/tool-contract/provider'
import { describe, expect, it } from 'vitest'
import { guestEntrySource, type GuestEntryContext } from '../src/guest-entry-source.ts'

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
      resultContract: describedAdoption({ owner: 'test', name: 'tool-result', revision: '1' }),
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
  const [block] = answer.content
  return { text: block?.kind === 'text' ? block.text : '', data: answer.data }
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

  it('gives a program no value for blocks to look at: the call failed, and of a write that is not to be sent again', async () => {
    const content = { content: [{ kind: 'text', text: 'two notes' }] }
    const reading = made({ programmable: true, run: () => content })
    expect(given(await reading.execute(call(false))).text).toBe('two notes')
    expect(await failureOf(reading)).toMatchObject({
      kind: 'fault',
      what: expect.stringContaining('a program takes a value'),
      effect: 'none',
    })
    const writing = made({ programmable: true, effect: 'write', run: () => content })
    expect(await failureOf(writing)).toMatchObject({ kind: 'fault', effect: 'unknown' })
  })

  it.each([
    ['yes', 'links: programmable is true or left out'],
    [true, /links: programmable says that it returns one value, and modalities/u],
  ])('refuses the source when programmable is %s and it carries images', (programmable, told) => {
    expect(() => made({ programmable, modalities: ['image'] })).toThrow(told)
  })

  it('opens the ports for the call as the host took it', async () => {
    const opened: Asked[] = []
    await made({}, undefined, opened).execute(call(false))
    expect(opened).toEqual([
      ['p', 'call-1', { tool: 'vault__links', command: 'run', arguments: { note: 'x' } }],
    ])
  })
})
