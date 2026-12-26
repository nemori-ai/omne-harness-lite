import type { JsonValue } from '@omne-harness/json-text'
import { createPassagesSource, PASSAGES_MENTION_SOURCE } from '@omne-harness/session-adapters'
import type { HistoryPage, Mention, SessionHistory } from '@omne-harness/session-contract'
import type { MentionGiven } from '@omne-harness/session-cordis-contract/cordis'
import { expect, it } from 'vitest'

const tree = (value: unknown): JsonValue =>
  Array.isArray(value)
    ? { kind: 'array', items: value.map(tree) }
    : typeof value === 'object' && value !== null
      ? {
          kind: 'object',
          entries: Object.entries(value).map(([key, each]) => ({ key, value: tree(each) })),
        }
      : typeof value === 'boolean'
        ? { kind: 'boolean', value }
        : { kind: 'string', value: String(value) }

type Said = Readonly<{ role: 'user' | 'assistant'; id: string; text: string; toHuman?: boolean }>
/** The newest last, as they were said; one page for each. */
function historyOf(said: readonly Said[] | 'refused', before: readonly Said[] = []) {
  const asked: object[] = []
  let pages: readonly Said[] = []
  const pageAt = (at: number) => {
    if (pages.length === 0) return { ok: { entries: [], exhausted: true, next: null } }
    const { role, id, text, toHuman = true } = pages[at]!
    const block = { id: 'b1', kind: 'text', text, visibility: { toHuman, toModel: true } }
    const payload = tree({ message: { id, role, blocks: [block] } })
    return {
      ok: {
        entries: [{ kind: `message.${role}`, payload }],
        exhausted: at === pages.length - 1,
        next: at === pages.length - 1 ? null : String(at + 1),
      } as unknown as HistoryPage,
    }
  }
  const history = {
    begin: async (input: { inherited?: true }) => {
      asked.push(input)
      pages = said === 'refused' ? [] : input.inherited === true ? before : said.toReversed()
      return said === 'refused' ? { failure: { kind: 'denied', action: 'x' } } : pageAt(0)
    },
    next: async ({ cursor }: { cursor: string }) => {
      asked.push({ cursor })
      return pageAt(Number(cursor))
    },
  } as unknown as Pick<SessionHistory<unknown>, 'begin' | 'next'>
  return { history, asked }
}
const given: MentionGiven = {
  principal: 'p',
  tenant: 't' as never,
  session: 's' as never,
  roots: [],
  missing: [],
  signal: new AbortController().signal,
}
const at = (identity: string, over: Partial<Mention> = {}): Mention => ({
  source: PASSAGES_MENTION_SOURCE,
  identity,
  version: null,
  shown: '@对话里的一段',
  by: 'person',
  at: null,
  isDrafted: false,
  ...over,
})
const SAID: readonly Said[] = [
  { role: 'user', id: 'm1', text: '看看' },
  { role: 'assistant', id: 'm2', text: 'one\ntwo\nthree' },
  { role: 'assistant', id: 'm3', text: 'hidden', toHuman: false },
]
const of = (said: readonly Said[] | 'refused', before?: readonly Said[]) => {
  const { history, asked } = historyOf(said, before)
  return { source: createPassagesSource(() => history), asked }
}

it('takes a block of a message of this session, looked for from the newest back, and tells who said it and where', async () => {
  const { source, asked } = of(SAID)
  const mention = at('["m2","b1"]', { lines: { from: 2, to: 3 } })
  const found = await source.check(given, mention)
  expect(found).toEqual({ kind: 'here', version: null, isChanged: false, lines: 3 })
  expect(asked).toHaveLength(2)
  expect(asked[0]).toMatchObject({
    principal: 'p',
    tenant: 't',
    session: 's',
    direction: 'backward',
  })
  if (found.kind !== 'here') throw new Error(found.kind)
  expect(await source.write(given, mention, found)).toBe(
    '这次对话里agent说过的一段，消息 "m2"，第 2 到 3 行。',
  )
  expect(await source.write(given, at('["m1","b1"]'), found)).toBe(
    '这次对话里人说过的一段，消息 "m1"。',
  )
})

it('takes what was said before the session was started from another, looked for last', async () => {
  const { source, asked } = of(SAID, [{ role: 'user', id: 'm0', text: 'first' }])
  expect(await source.check(given, at('["m0","b1"]'))).toMatchObject({ kind: 'here' })
  expect(asked.at(-1)).toMatchObject({ inherited: true, direction: 'forward' })
})

it('goes over the conversation once for all that one message points at', async () => {
  const { source, asked } = of(SAID, [{ role: 'user', id: 'm0', text: 'first' }])
  const message = { ...given }
  const all = ['["m0","b1"]', '["m2","b1"]', '["m9","b1"]', '["m1","b1"]', '["m1","b1"]'].map(
    identity => at(identity),
  )
  const found = await Promise.all(all.map(each => source.check(message, each)))
  expect(found.map(({ kind }) => kind)).toEqual(['here', 'here', 'gone', 'here', 'here'])
  await source.write(message, all[1]!, found[1] as never)
  expect(asked).toHaveLength(SAID.length + 1)
})

it.each([
  ['a message that was not said here', '["m9","b1"]'],
  ['a block it does not have', '["m2","b9"]'],
  ['what a person does not see', '["m3","b1"]'],
  ['a name it does not know', 'm2'],
  ['a name of more than there is', '["m2","b1","c"]'],
])('%s is gone', async (_what, identity) => {
  expect(await of(SAID).source.check(given, at(identity))).toEqual({ kind: 'gone' })
})

it('a conversation that cannot be read is not told as one without it', async () => {
  const told = { kind: 'unavailable', diagnostic: expect.any(String) as string }
  expect(await of('refused').source.check(given, at('["m1","b1"]'))).toEqual(told)
  const nobody = createPassagesSource(() => undefined)
  expect(await nobody.check(given, at('["m1","b1"]'))).toEqual(told)
})

it('is found by nothing typed, and at no path', () => {
  const { source } = of(SAID)
  expect([source.find, source.locate]).toEqual([undefined, undefined])
})
