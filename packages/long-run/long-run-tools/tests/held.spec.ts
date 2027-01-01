import type { Deps } from '@omne-harness/long-run'
import { LINE } from '@omne-harness/long-run/testing'
import { expect, it } from 'vitest'
import { textOf, world } from './world.ts'

const RULE = '没叫动手就先别动手'

/** A book the person opened after they said the rule, and a model that answers `word` for every ask. */
async function opened(word: string) {
  const holding: Deps['holding'] = {
    line: 0.2,
    ask: async (_caller, { request }) =>
      Object.fromEntries(
        Object.keys(request.questions).map(id => [id, { type: 'choice', choice: word }]),
      ),
  }
  const made = world({ holding })
  made.says(RULE)
  const opening = { session: LINE, operation: 'open', call: null, asks: [] }
  await made.longRuns.open(made.caller, opening)
  made.says('下一单')
  return made
}

it('an ask against what they said comes back with their words, and the command it names is one the book takes', async () => {
  const { run } = await opened('W1')
  const text = textOf(await run('record', { words: ['W1', 'W2'], asks: ['修下一单'] }))
  expect(text).toContain(`Before you go on, hold R1 against what they said:\nW1: ${RULE}\n`)
  const named = /LongRun (\{.*\}\})\. If one does/u.exec(text)?.[1] ?? ''
  const { command, params } = JSON.parse(named) as { command: 'record'; params: object }
  expect(command).toBe('record')
  expect(textOf(await run(command, params))).toContain('R1 is with you (wording 2)')
})

it.each([{ changes: [{ ask: 'R1', says: '只看下一单', looser: true }] }, { drops: ['R1'] }])(
  'to come back to their words puts up no card: %j',
  async given => {
    const { run } = await opened('W1')
    await run('record', { words: ['W1', 'W2'], asks: ['修下一单'] })
    const ended = await run('record', { words: ['W1'], ...given })
    expect('cards' in ended).toBe(false)
    expect(textOf(ended)).toMatch(/R1 is (with you \(wording 2\)|dropped)/u)
  },
)

it('what only asks for less, with no word of theirs against what it was, is theirs to let', async () => {
  const { run } = await opened('fits')
  await run('record', { words: ['W1', 'W2'], asks: ['修下一单'] })
  const changes = [{ ask: 'R1', says: '只修一半', looser: true }]
  expect('cards' in (await run('record', { words: ['W1'], changes }))).toBe(true)
})

it('an ask that fits is answered as ever', async () => {
  const { run } = await opened('fits')
  expect(textOf(await run('record', { words: 'new', asks: ['只看下一单'] }))).toBe(
    'done LongRun record\nR1 is with you: 只看下一单\nOpen: 1 with you (R1).',
  )
})

it('a word too long to show whole says how much is left out', async () => {
  const { run, says } = await opened('W3')
  says('长'.repeat(6_010))
  const text = textOf(await run('record', { words: 'new', asks: ['修'] }))
  expect(text).toContain('\n(10 more characters are left out)\n')
})
