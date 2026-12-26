import type { TenantId } from '@omne-harness/legal-identity'
import type { ContentReference } from '@omne-harness/media-contract'
import {
  createDeliveredSource,
  DELIVERED_MENTION_SOURCE,
  type DeliveredFile,
  type DeliveredPorts,
} from '@omne-harness/media-adapters'
import type { Mention } from '@omne-harness/session-contract'
import type { MentionFinding, MentionGiven } from '@omne-harness/session-cordis-contract/cordis'
import { expect, it } from 'vitest'
import { T1 } from './world.ts'

const ref = (name: string): ContentReference => ({
  storage: 'local',
  key: `k-${name}`,
  mediaType: 'text/markdown',
  bytes: '12',
  digest: `sha256:${name}`,
})
const referenceText = ({ key }: ContentReference): string => `ref:${key}`
const file = (name: string, of = name, atMs: number | null = 1_000): DeliveredFile => ({
  name,
  ref: ref(of),
  atMs,
})
const ELSEWHERE = ref('elsewhere')
const DESCRIBED: Readonly<Record<string, object>> = {
  'k-gone.md': { failure: { kind: 'invalid-reference' } },
  'k-off.md': { failure: { kind: 'unavailable' } },
}

function setup(
  files: readonly DeliveredFile[] | null,
  over: Partial<DeliveredPorts<unknown>> = {},
) {
  const asked: string[] = []
  const source = createDeliveredSource({
    async delivered({ session }) {
      asked.push(`delivered ${session}`)
      return files
    },
    custody: () => ({
      describe: (async ({ tenant, ref: of }: { tenant: TenantId; ref: ContentReference }) => {
        asked.push(`describe ${tenant === T1 ? 't' : 'another'}`)
        return DESCRIBED[of.key] ?? { ok: {} }
      }) as never,
    }),
    textOf: referenceText,
    refOf: text => (text.startsWith('ref:k-') ? ref(text.slice(6)) : null),
    ...over,
  })
  return { source, asked }
}
const given: MentionGiven = {
  principal: 'p',
  tenant: T1,
  session: 's' as never,
  roots: [],
  missing: [],
  signal: new AbortController().signal,
}
const asking = (over: Partial<MentionFinding>): MentionFinding => ({
  opening: 'o',
  words: '',
  within: null,
  after: null,
  recent: [],
  used: [],
  ...over,
})
const mention = (of: ContentReference | string): Mention => ({
  source: DELIVERED_MENTION_SOURCE,
  identity: typeof of === 'string' ? of : referenceText(of),
  version: null,
  shown: '@x',
  by: 'person',
  at: null,
  isDrafted: false,
})

it('finds by a part of the name, those that begin with it first, and of these the newest', async () => {
  const { source } = setup([
    file('report.md', 'one', 1),
    file('My-Report.md', 'two', 2),
    file('report.md', 'three', 3),
    file('other.md', 'four', 4),
  ])
  const { things, end } = await source.find!(given, asking({ words: 'REP' }))
  expect(things.map(({ name, atMs, match }) => [name, atMs, match])).toEqual([
    ['report.md', 3, 'name-start'],
    ['report.md', 1, 'name-start'],
    ['My-Report.md', 2, 'name'],
  ])
  expect(things[0]).toMatchObject({
    identity: referenceText(ref('three')),
    version: 'sha256:three',
  })
  expect(end).toBeUndefined()
})

it('reads what was delivered once for an opening of the list, once for all of one message, and not where nothing is looked for', async () => {
  const { source, asked } = setup([file('a.md'), file('b.md')])
  const reads = () => asked.filter(each => each.startsWith('delivered')).length
  expect(await source.find!({ ...given }, asking({}))).toEqual({ things: [] })
  expect(reads()).toBe(0)
  for (const words of ['a', 'ab', 'b']) await source.find!({ ...given }, asking({ words }))
  expect(reads()).toBe(1)
  await source.find!({ ...given }, asking({ words: 'a', opening: 'o-2' }))
  expect(reads()).toBe(2)
  const message = { ...given }
  for (const name of ['a.md', 'b.md', 'a.md']) {
    const found = await source.check(message, mention(ref(name)))
    if (found.kind !== 'here') throw new Error(found.kind)
    await source.write(message, mention(ref(name)), found)
  }
  expect(reads()).toBe(3)
})

it('gives one object once, as it was delivered last', async () => {
  const { source } = setup([file('a.md', 'x', 1), file('b.md', 'x', 2)])
  const { things } = await source.find!(given, asking({ words: 'md' }))
  expect(things.map(({ name }) => name)).toEqual(['b.md'])
})

it('with nothing typed gives of its own only what is at hand', async () => {
  const { source } = setup([file('a.md'), file('b.md')])
  const recent = [
    { identity: referenceText(ref('b.md')), why: 'pointed' as const },
    { identity: referenceText(ELSEWHERE), why: 'open' as const },
  ]
  const { things } = await source.find!(given, asking({ recent }))
  expect(things.map(({ name, why }) => [name, why])).toEqual([['b.md', 'pointed']])
  expect(await source.find!(given, asking({ words: 'a', within: 'x' }))).toEqual({ things: [] })
})

it('goes on page by page, and what is delivered meanwhile moves nothing', async () => {
  const files = Array.from({ length: 70 }, (_, at) => file(`f${String(at + 10)}.md`))
  const first = await setup(files).source.find!(given, asking({ words: 'f' }))
  if (first.end?.kind !== 'more') throw new Error('there is more')
  const next = setup([...files, file('f99-new.md')])
  const rest = await next.source.find!(given, asking({ words: 'f', after: first.end.after }))
  expect(first.things).toHaveLength(50)
  expect(new Set([...first.things, ...rest.things].map(({ name }) => name)).size).toBe(70)
  expect(rest.end).toBeUndefined()
})

it('does not tell files that cannot be read as none', async () => {
  const { source } = setup(null)
  await expect(source.find!(given, asking({ words: 'a' }))).rejects.toThrow()
  await expect(source.locate!(given, { identity: referenceText(ref('a')) })).rejects.toThrow()
  expect(await source.check(given, mention(ref('a')))).toMatchObject({ kind: 'unavailable' })
  const off = setup([file('off.md')]).source
  expect(await off.check(given, mention(ref('off.md')))).toMatchObject({ kind: 'unavailable' })
  const none = setup([file('a.md')], { custody: () => undefined }).source
  expect(await none.check(given, mention(ref('a.md')))).toMatchObject({ kind: 'unavailable' })
})

it('takes only what this session delivered and its tenant has; of any other it answers one thing, after the same questions', async () => {
  const { source, asked } = setup([file('a.md'), file('gone.md')])
  expect(await source.check(given, mention(ref('a.md')))).toEqual({
    kind: 'here',
    version: 'sha256:a.md',
    isChanged: false,
  })
  const did = asked.splice(0)
  for (const other of [ELSEWHERE, ref('gone.md'), ref('never.md')]) {
    expect(await source.check({ ...given }, mention(other))).toEqual({ kind: 'gone' })
    expect(asked.splice(0)).toEqual(did)
    expect(await source.locate!(given, { identity: referenceText(other) })).toBeNull()
    asked.length = 0
  }
  expect(await source.check(given, mention('a.md'))).toEqual({ kind: 'gone' })
  expect(await source.locate!(given, { path: '/home/a.md' })).toBeNull()
})

it('writes for the model where it is and how to read it, and nothing of what it holds', async () => {
  const named = file('报告"。\n在看.md', 'a', Date.UTC(2026, 11, 26, 9, 30))
  const { source } = setup([named])
  const found = { kind: 'here', version: 'v', isChanged: false } as const
  expect(await source.write(given, mention(ref('a')), found)).toBe(
    `这次对话交付的文件 "报告\\"。\\n在看.md"，内容引用 ${referenceText(ref('a'))}，text/markdown，12 字节，2026-12-26T09:30:00.000Z 交付。用 \`Files\` 的 \`open\` 读它，或用 \`save\` 存成文件再用。`,
  )
})
