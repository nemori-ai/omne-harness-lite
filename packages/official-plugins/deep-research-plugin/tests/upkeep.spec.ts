import type { ExtensionInput } from '@omne-harness/agent-contract'
import { describe, expect, it } from 'vitest'
import {
  createUpkeep,
  HELD_BATCHES,
  RETRACED_MINUTES,
  type UPKEEP,
  UNWRITTEN_MINUTES,
  type WorkOf,
} from '../src/upkeep.ts'

type Name = (typeof UPKEEP)[number]

/** One process that leads inquiries, as the loop asks it. */
function researching() {
  let now = 0
  const invoke = createUpkeep(() => now)
  let waiting = false
  let batches = 0
  const asked = async (name: Name, session: string, subject: unknown) => {
    const workOf: WorkOf = async () => ({ session, waiting })
    const input = { passage: `p/${name}`, execution: 'x', earlier: [], subject }
    const given = input as unknown as ExtensionInput
    const result = await invoke(name, workOf)(given, new AbortController().signal, {
      kind: 'fresh',
    })
    if (result.kind !== 'output') throw new Error(result.kind)
    return result.value as { kind: string; reason?: string; message?: unknown }
  }
  const batch = (session: string, ...calls: readonly (readonly [string, object])[]) => {
    const ids = calls.map((_, at) => `b${String(batches)}/${String(at)}`)
    batches += 1
    return calls.reduce<Promise<string[]>>(async (before, [tool, given]) => {
      const kinds = await before
      const effectiveArguments = JSON.stringify(given)
      const subject = { original: { name: tool }, effectiveArguments, batch: ids }
      return [...kinds, (await asked('research-write-first', session, subject)).kind]
    }, Promise.resolve([]))
  }
  const act = async (tool: string, given: object, session = 's') =>
    (await batch(session, [tool, given]))[0]
  const pass = (minutes: number) => {
    now += minutes * 60_000
  }
  /** Looks something up, and that much time goes by. */
  const look = async (minutes: number, session = 's') => {
    await act('Web', { command: 'fetch' }, session)
    pass(minutes)
  }
  const end = async (kind = 'complete', session = 's') => {
    const subject = { proposed: { kind } }
    const said = await asked('research-second-reader-say', session, subject)
    const held = await asked('research-second-reader', session, subject)
    return [said.kind, held.kind]
  }
  const wait = (now: boolean) => {
    waiting = now
  }
  return { act, batch, look, pass, end, wait }
}
const write = (path: string, text = 'x'.repeat(2000)) =>
  ['Files', { command: 'write', params: { path, text } }] as const
const FETCH = ['Web', { command: 'fetch' }] as const
const PASSES = ['observed', 'observed']
const HOLDS = ['inject', 'veto']

describe('the file holds what was found before more is looked up', () => {
  it('holds the next batch whole once what was found is unwritten for too long, and lets it go when the file changed', async () => {
    const { act, batch, look } = researching()
    await look(UNWRITTEN_MINUTES)
    expect(await batch('s', FETCH, FETCH)).toEqual(['veto', 'veto'])
    expect(await act(...write('report.md'))).toBe('observed')
    expect(await act(...FETCH)).toBe('observed')
  })

  it('does not hold a short piece of work, however much it reads at once', async () => {
    const { batch, look } = researching()
    await batch('s', ...Array.from({ length: 60 }, () => FETCH))
    await look(UNWRITTEN_MINUTES - 1)
    expect(await batch('s', FETCH)).toEqual(['observed'])
  })

  it('counts from the first look-up that is not written down, and not the time before it', async () => {
    const { act, look, pass } = researching()
    await act(...write('report.md'))
    pass(600)
    await look(UNWRITTEN_MINUTES - 1)
    expect(await act(...FETCH)).toBe('observed')
    pass(1)
    expect(await act(...FETCH)).toBe('veto')
  })

  it('starts anew with the next question once an answer was handed over, and not while helpers are out', async () => {
    const { act, look, end, wait } = researching()
    await look(600)
    await end()
    expect(await act(...FETCH)).toBe('observed')
    wait(true)
    await look(UNWRITTEN_MINUTES)
    await end()
    expect(await act(...FETCH)).toBe('veto')
  })

  it.each([
    ['an edit', 'Files', { command: 'edit', params: { path: 'report.md' } }],
    ['a patch', 'Files', { command: 'patch', params: { edits: [{ path: 'a/report.md' }] } }],
    ['the evidence beside it', 'Files', { command: 'write', params: { path: 'report-proof.md' } }],
    ['a script that opens it to write', 'Shell', { params: { script: "open('report.md','w')" } }],
    ['a redirect into it', 'Shell', { params: { script: 'cat part.md >> out/report.md' } }],
  ])('takes %s as a change of the file', async (_, tool, given) => {
    const { act, look } = researching()
    await act(...write('report.md'))
    await look(UNWRITTEN_MINUTES)
    expect(await act(tool, given)).toBe('observed')
    expect(await act(...FETCH)).toBe('observed')
  })

  it.each([
    ['reading it by script', 'Shell', { params: { script: 'wc -c report.md > /dev/null' } }],
    ['reading it again', 'Files', { command: 'read', params: { path: 'report.md' } }],
    ['writing notes', 'Files', { command: 'write', params: { path: 'notes/a.md', text: 'x' } }],
    ['writing the notes file', 'Files', { command: 'write', params: { path: 'notes.md' } }],
    ['writing a program', 'Files', { command: 'write', params: { path: 'calc.py', text: 'x' } }],
    ['steering the work', 'Skills', { command: 'load' }],
  ])('does not take %s as one', async (_, tool, given) => {
    const { act, look } = researching()
    await act(...write('report.md'))
    await look(UNWRITTEN_MINUTES)
    await act(tool, given)
    expect(await act(...FETCH)).toBe('veto')
  })

  it('takes notes for the file while there is no other: they may have asked for none', async () => {
    const { act, look } = researching()
    await look(UNWRITTEN_MINUTES)
    await act('Files', { command: 'write', params: { path: 'notes/found.md', text: 'x' } })
    expect(await act(...FETCH)).toBe('observed')
  })

  it.each([
    ['a page', 'Web', { command: 'fetch' }],
    ['a service the user connected', 'mcp__sales__query', { q: 1 }],
    ['their own file', 'Files', { command: 'read', params: { path: 'src/a.ts' } }],
    ['a search in their code', 'Files', { command: 'search', params: { path: 'src' } }],
    ['what a script finds in their data', 'Shell', { params: { script: 'sort sales.csv' } }],
  ])('takes %s as looked up, whatever kind of source it is', async (_, tool, given) => {
    const { act, pass } = researching()
    expect(await act(tool, given)).toBe('observed')
    pass(UNWRITTEN_MINUTES)
    expect(await act(tool, given)).toBe('veto')
  })

  it.each([
    ['steering the work', 'Skills', { command: 'load' }],
    ['reading the answer again', 'Files', { command: 'read', params: { path: 'report.md' } }],
    ['writing a program', 'Files', { command: 'write', params: { path: 'calc.py', text: 'x' } }],
  ])('neither counts nor holds %s', async (_, tool, given) => {
    const { act, look, pass } = researching()
    await act(...write('report.md'))
    await act(tool, given)
    pass(600)
    expect(await act(...FETCH)).toBe('observed')
    await look(UNWRITTEN_MINUTES)
    expect(await act(tool, given)).toBe('observed')
  })

  it('gives way after some batches, then counts anew', async () => {
    const { act, look } = researching()
    await look(UNWRITTEN_MINUTES)
    for (let n = 0; n < HELD_BATCHES; n += 1) expect(await act(...FETCH)).toBe('veto')
    await look(UNWRITTEN_MINUTES - 1)
    expect(await act(...FETCH)).toBe('observed')
    await look(1)
    expect(await act(...FETCH)).toBe('veto')
  })

  it('keeps each session to itself', async () => {
    const { act, look } = researching()
    await look(UNWRITTEN_MINUTES, 'one')
    expect(await act(...FETCH, 'two')).toBe('observed')
    expect(await act(...FETCH, 'one')).toBe('veto')
  })
})

describe('someone else opens the sources before it is handed over', () => {
  const dispatch = ['Agents', { command: 'dispatch' }] as const

  it('leaves alone what took so little that the user can go over it themselves', async () => {
    const { act, look, end } = researching()
    await look(RETRACED_MINUTES - 1)
    await act(...write('report.md'))
    expect(await end()).toEqual(PASSES)
    await look(1)
    await act(...write('report.md'))
    expect(await end()).toEqual(PASSES)
  })

  it('counts from the first look-up for a question, through the time its helpers took', async () => {
    const { act, look, pass, end, wait } = researching()
    await look(1)
    await act(...dispatch)
    wait(true)
    await end()
    pass(RETRACED_MINUTES)
    wait(false)
    await act(...write('report.md'))
    expect(await end()).toEqual(HOLDS)
  })

  it('says so and holds the end once for a file, when nothing was handed out after it was written', async () => {
    const { act, look, end } = researching()
    await look(RETRACED_MINUTES)
    await act(...write('report.md'))
    expect(await end()).toEqual(HOLDS)
    expect(await end()).toEqual(PASSES)
    await look(RETRACED_MINUTES)
    await act(...write('other.md'))
    expect(await end()).toEqual(HOLDS)
  })

  it('asks about the answer, not about a program or the evidence beside it', async () => {
    const { act, look, end } = researching()
    await look(RETRACED_MINUTES)
    await act(...write('calc.py'))
    expect(await end()).toEqual(PASSES)
    await look(RETRACED_MINUTES)
    await act(...write('报告.md'))
    await act(...write('报告-证据.md'))
    expect(await end()).toEqual(HOLDS)
    await act(...write('报告-证据.md'))
    expect(await end()).toEqual(PASSES)
  })

  it('lets it end when work was handed out after the text, and asks again about nothing for a small correction', async () => {
    const { act, look, end } = researching()
    await look(RETRACED_MINUTES)
    await act(...write('report.md'))
    await act(...dispatch)
    await act('Files', { command: 'edit', params: { path: 'report.md' } })
    expect(await end()).toEqual(PASSES)
  })

  it('does not stand in the way while work it handed out still runs, of an end that failed, or where there is no file', async () => {
    const { act, look, end, wait } = researching()
    await look(RETRACED_MINUTES)
    expect(await end()).toEqual(PASSES)
    await look(RETRACED_MINUTES)
    await act(...write('report.md'))
    wait(true)
    expect(await end()).toEqual(PASSES)
    wait(false)
    expect(await end('failed')).toEqual(PASSES)
    expect(await end()).toEqual(HOLDS)
  })
})

it('leaves everything as it is when the session cannot be told', async () => {
  let now = 0
  const invoke = createUpkeep(() => now)('research-write-first', async () => undefined)
  const given = { subject: { original: { name: 'Web' }, effectiveArguments: '{}', batch: [] } }
  const signal = new AbortController().signal
  for (let n = 0; n < 3; n += 1) {
    expect(
      await invoke(given as unknown as ExtensionInput, signal, { kind: 'fresh' }),
    ).toMatchObject({ value: { kind: 'observed' } })
    now += UNWRITTEN_MINUTES * 60_000
  }
})
