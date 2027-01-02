import type { ExtensionInput } from '@omne-harness/agent-contract'
import { describe, expect, it } from 'vitest'
import { HELD_BATCHES, UNWRITTEN_MINUTES, writeFirst } from '../src/write-first.ts'

/** One process that leads inquiries, as the loop asks it. */
function researching(isNamed: (given: unknown) => Promise<boolean> = async () => true) {
  let now = 0
  let batches = 0
  const told: string[] = []
  const invoke = writeFirst(isNamed, () => now)
  const batch = (turn: string, ...calls: readonly (readonly [string, object])[]) => {
    const ids = calls.map((_, at) => `b${String(batches)}/${String(at)}`)
    batches += 1
    const asked = calls.map(async ([name, given]) => {
      const effectiveArguments = JSON.stringify(given)
      const subject = { original: { name }, effectiveArguments, batch: ids }
      const input = { passage: 'p', execution: turn, earlier: [], subject }
      const result = await invoke(
        input as unknown as ExtensionInput,
        new AbortController().signal,
        { kind: 'fresh' },
      )
      if (result.kind !== 'output') throw new Error(result.kind)
      const { kind, reason } = result.value as { kind: string; reason?: string }
      if (reason !== undefined) told.push(reason)
      return kind
    })
    return Promise.all(asked)
  }
  const act = async (tool: string, given: object, turn = 'one') =>
    (await batch(turn, [tool, given]))[0]
  const pass = (minutes: number) => {
    now += minutes * 60_000
  }
  /** Looks something up, and that much time goes by. */
  const look = async (minutes: number, turn = 'one') => {
    await act('Web', { command: 'fetch' }, turn)
    pass(minutes)
  }
  return { act, batch, look, pass, told }
}
const write = (path: string) => ['Files', { command: 'write', params: { path } }] as const
const FETCH = ['Web', { command: 'fetch' }] as const

describe('the file holds what was found before more is looked up', () => {
  it('holds the next batch whole once what was found is unwritten for too long, and lets it go when the file changed', async () => {
    const { act, batch, look } = researching()
    await look(UNWRITTEN_MINUTES)
    expect(await batch('one', FETCH, FETCH)).toEqual(['veto', 'veto'])
    expect(await act(...write('report.md'))).toBe('observed')
    expect(await act(...FETCH)).toBe('observed')
  })

  it('does not hold a short piece of work, however much it reads at once', async () => {
    const { batch, look } = researching()
    await batch('one', ...Array.from({ length: 60 }, () => FETCH))
    await look(UNWRITTEN_MINUTES - 1)
    expect(await batch('one', FETCH)).toEqual(['observed'])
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

  it.each([
    ['an edit', 'Files', { command: 'edit', params: { path: 'report.md' } }],
    ['a patch', 'Files', { command: 'patch', params: { edits: [{ path: 'a/report.md' }] } }],
    ['the evidence beside it', 'Files', { command: 'write', params: { path: 'report-proof.md' } }],
    ['a script that opens it to write', 'Shell', { params: { script: "open('report.md','w')" } }],
    [
      'a script that changes it in place',
      'Shell',
      { params: { script: 'sed -i s/a/b/ report.md' } },
    ],
    ['a redirect into it', 'Shell', { params: { script: 'cat part.md >> out/report.md' } }],
    ['a program they may have asked for', 'Files', { command: 'write', params: { path: 'q.sql' } }],
  ])('takes %s as a change of the file', async (_, tool, given) => {
    const { act, look } = researching()
    await act(...write('report.md'))
    await look(UNWRITTEN_MINUTES)
    expect(await act(tool, given)).toBe('observed')
    expect(await act(...FETCH)).toBe('observed')
  })

  it.each([
    ['reading it by script', 'Shell', { params: { script: 'wc -c report.md > /dev/null' } }],
    ['changing another file in place', 'Shell', { params: { script: 'sed -i s/a/b/ data.csv' } }],
    ['reading it again', 'Files', { command: 'read', params: { path: 'report.md' } }],
    ['writing notes', 'Files', { command: 'write', params: { path: 'notes/a.md', text: 'x' } }],
    ['writing the notes file', 'Files', { command: 'write', params: { path: 'notes.md' } }],
    ['a download into the notes', 'Shell', { params: { script: 'curl -s x > notes/a.html' } }],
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
    await act(...write('notes/found.md'))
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
  ])('neither counts nor holds %s', async (_, tool, given) => {
    const { act, look, pass } = researching()
    await act(...write('report.md'))
    await act(tool, given)
    pass(600)
    expect(await act(...FETCH)).toBe('observed')
    await look(UNWRITTEN_MINUTES)
    expect(await act(tool, given)).toBe('observed')
  })

  it.each([
    ['saves a table', "df.to_csv('suppliers.csv')"],
    ['opens a file to write', "with open('out/table.md', 'w') as f: f.write(t)"],
    ['redirects into a file', 'node make.mjs > report.md'],
  ])('takes a script that %s as the first version of the file', async (_, script) => {
    const { act, look } = researching()
    await look(UNWRITTEN_MINUTES)
    expect(await act('Shell', { params: { script } })).toBe('observed')
    expect(await act(...FETCH)).toBe('observed')
  })

  it('does not count the time in which the user is asked', async () => {
    const { act, look, pass } = researching()
    await look(1)
    await act('Ask', { question: 'Which year?' })
    pass(600)
    expect(await act(...FETCH)).toBe('observed')
  })

  it('takes a file whose name only ends in notes for theirs', async () => {
    const { act, look } = researching()
    await act(...write('report.md'))
    await look(UNWRITTEN_MINUTES)
    await act(...write('release-notes.md'))
    expect(await act(...FETCH)).toBe('observed')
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

  it('counts a batch once, however many of its calls are held', async () => {
    const { batch, look } = researching()
    await look(UNWRITTEN_MINUTES)
    for (let n = 0; n < HELD_BATCHES; n += 1)
      expect(await batch('one', FETCH, FETCH, FETCH)).toEqual(['veto', 'veto', 'veto'])
    expect(await batch('one', FETCH, FETCH)).toEqual(['observed', 'observed'])
  })

  it('says for how long, and that what they have goes into the file first', async () => {
    const { act, look, told } = researching()
    await look(UNWRITTEN_MINUTES + 3)
    await act(...FETCH)
    expect(told).toHaveLength(1)
    expect(told[0]).toContain(`For ${String(UNWRITTEN_MINUTES + 3)} minutes`)
    expect(told[0]).toContain('Bring the file up to date first')
  })

  it('forgets the turns of long ago, and not one that still goes on', async () => {
    const { act, look } = researching()
    await look(0, 'left')
    await look(0, 'goes on')
    for (let n = 0; n < 2_000; n += 1) {
      await act(...FETCH, `other ${String(n)}`)
      if (n % 100 === 0) await act('Skills', { command: 'load' }, 'goes on')
    }
    await look(UNWRITTEN_MINUTES, 'last')
    expect(await act(...FETCH, 'left')).toBe('observed')
    expect(await act(...FETCH, 'goes on')).toBe('veto')
  })

  it('keeps each turn to itself: what an earlier one found went to the user with its answer', async () => {
    const { act, look } = researching()
    await look(UNWRITTEN_MINUTES, 'one')
    expect(await act(...FETCH, 'two')).toBe('observed')
    expect(await act(...FETCH, 'one')).toBe('veto')
  })

  it('lets everything by in a session the researcher does not lead, and asks only when it would hold', async () => {
    const asked: unknown[] = []
    const { act, look } = researching(async given => {
      asked.push(given)
      return false
    })
    await look(UNWRITTEN_MINUTES - 1)
    await look(1)
    expect(asked).toEqual([])
    expect(await act(...FETCH)).toBe('observed')
    expect(asked).toHaveLength(1)
  })
})
