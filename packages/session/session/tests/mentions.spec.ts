import type {
  Mention,
  MentionCheck,
  SessionCommand,
  SessionFailure,
  UtteranceResolver,
} from '@omne-harness/session-contract'
import { operationId, ordinaryInput, succeeded } from '@omne-harness/session-contract/testing'
import { afterEach, expect, it, vi } from 'vitest'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, type Harness, type HarnessOptions } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

const mention = (over: Partial<Mention> = {}): Mention => ({
  source: 'workspace',
  identity: 'a',
  version: 'v1',
  shown: '结算流程.excalidraw',
  by: 'interface',
  at: null,
  isDrafted: false,
  ...over,
})
const byPerson = mention({ by: 'person', identity: 'b' })

/** Does with what the words point at what the resolver of the release does, and nothing else. */
const resolver: UtteranceResolver<string> = {
  name: 'test',
  async resolve({ original, pointed }) {
    const settled = await pointed?.settle()
    if (settled === undefined) return { kind: 'input', effective: original }
    if (settled.kind === 'refused') return { kind: 'refused', reason: 'gone', mention: settled }
    const visibility = { toHuman: false, toModel: true }
    const added = settled.appended.map((each, at) => ({
      kind: 'text',
      id: `m-${String(at)}`,
      visibility,
      ...each,
    }))
    const effective = { ...original, blocks: [...original.blocks, ...added] } as typeof original
    return { kind: 'input', effective, mentions: settled.held }
  },
}

async function service(found: MentionCheck, options: Partial<HarnessOptions> = {}) {
  const check = vi.fn(async () => found)
  const h = await harness({
    backend: memoryBackend,
    resolver,
    mentions: { open: () => check },
    ...options,
  })
  open.push(h)
  await h.create()
  const committed: SessionCommand[] = []
  h.view.onCommit((input, next) => {
    committed.push(input.command)
    return next()
  })
  const send = (mentions: readonly Mention[], operation = 'accept-1') =>
    h.faces('intake').work.accept({
      ...h.access(),
      operation: operationId(operation),
      value: ordinaryInput('in-1'),
      mentions,
    })
  const taken = () => {
    const command = committed.findLast(({ kind }) => kind === 'accept')
    if (command?.kind !== 'accept' || command.input.value.kind !== 'ordinary') return null
    const { message, mentions } = command.input.value
    return { mentions, blocks: message.blocks.length }
  }
  return { h, check, send, taken, committed }
}
const HERE: MentionCheck = {
  kind: 'here',
  version: 'v2',
  says: '工作区 shop，结算流程.excalidraw。',
}
const failureOf = (answer: unknown): SessionFailure =>
  (answer as { failure: SessionFailure }).failure

it('commits the words, what they point at and the version it was found at in one step', async () => {
  const w = await service(HERE)
  succeeded(await w.send([mention()]), 'accept')
  const { isDrafted: _isDrafted, ...held } = mention({ version: 'v2' })
  expect(w.taken()).toEqual({ mentions: [held], blocks: 2 })
})

it('sent again it is the same input, and nothing is checked a second time though the thing changed since', async () => {
  const w = await service(HERE)
  succeeded(await w.send([mention()]), 'accept')
  w.check.mockResolvedValue({ kind: 'gone' })
  expect(succeeded(await w.send([mention()]), 'again')).toMatchObject({ recovered: true })
  expect(w.check).toHaveBeenCalledOnce()
  expect(succeeded(await w.send([]), 'nothing on screen now')).toMatchObject({ recovered: true })
  expect(failureOf(await w.send([byPerson]))).toMatchObject({ kind: 'conflict' })
})

it('one a person pointed at that is gone commits nothing, and one the interface added is left out', async () => {
  const w = await service({ kind: 'gone', movedTo: 'c' })
  expect(failureOf(await w.send([mention(), byPerson]))).toMatchObject({
    kind: 'invalid',
    mention: { mention: 1, why: 'gone', movedTo: 'c' },
  })
  expect(w.committed).toEqual([])
  succeeded(await w.send([mention()], 'accept-2'), 'without it')
  expect(w.taken()).toEqual({ mentions: undefined, blocks: 1 })
})

it('one that does not fit the words is refused before anything looks for it', async () => {
  const w = await service(HERE)
  expect(failureOf(await w.send([byPerson, mention({ at: { from: 0, to: 1 } })]))).toMatchObject({
    kind: 'invalid',
    field: 'mentions[1]',
  })
  expect(w.check).not.toHaveBeenCalled()
})

it('without a resolver a person is told, and what the interface added never holds the words back', async () => {
  const w = await service(HERE, { resolver: 'none' })
  expect(failureOf(await w.send([byPerson]))).toMatchObject({
    mention: { mention: 0, why: 'no-source' },
  })
  succeeded(await w.send([mention()], 'accept-2'), 'without it')
  expect(w.taken()).toEqual({ mentions: undefined, blocks: 1 })
})

it('with nobody to check, a person is told it cannot be checked now, and it is no reason to wait', async () => {
  const h = await harness({ backend: memoryBackend, resolver })
  open.push(h)
  await h.create()
  const send = (mentions: readonly Mention[], operation: string) =>
    h.faces('intake').work.accept({
      ...h.access(),
      operation: operationId(operation),
      value: ordinaryInput('in-1'),
      mentions,
    })
  expect(failureOf(await send([byPerson], 'a'))).toMatchObject({
    kind: 'invalid',
    mention: { why: 'unavailable' },
  })
  succeeded(await send([mention()], 'b'), 'without it')
})

it('words that fit are taken though what is on screen would make them too long, and what a person named still counts', async () => {
  const w = await service(HERE)
  w.h.view.onCommit(async ({ command }, next) => {
    const isLong =
      command.kind === 'accept' &&
      command.input.value.kind === 'ordinary' &&
      command.input.value.message.blocks.length > 1
    if (!isLong) w.committed.push(command)
    return isLong ? { failure: { kind: 'limited', resource: 'input-bytes', limit: 9 } } : next()
  })
  succeeded(await w.send([mention()]), 'without it')
  expect(w.taken()).toEqual({ mentions: undefined, blocks: 1 })
  expect(failureOf(await w.send([byPerson, mention()], 'accept-2'))).toMatchObject({
    kind: 'limited',
  })
})

it('words too long say which of the things pointed at quotes the most, counted as they were brought', async () => {
  const w = await service(HERE)
  w.h.view.onCommit(async () => ({
    failure: { kind: 'limited', resource: 'input-bytes', limit: 9 },
  }))
  const quoting = (text: string) => ({ ...byPerson, at: null, quote: { text, isDrafted: false } })
  const failed = async (mentions: readonly Mention[], operation: string) =>
    failureOf(await w.send(mentions, operation))
  expect(await failed([mention(), quoting('a'), quoting('很长的一段')], 'a')).toEqual({
    kind: 'limited',
    resource: 'input-bytes',
    limit: 9,
    mention: 2,
  })
  expect(await failed([byPerson], 'b')).toEqual({
    kind: 'limited',
    resource: 'input-bytes',
    limit: 9,
  })
})

it('one that went while the words were made lighter is named by its place among all that were brought', async () => {
  const w = await service(HERE)
  w.h.view.onCommit(async () => {
    w.check.mockResolvedValue({ kind: 'gone' })
    return { failure: { kind: 'limited', resource: 'input-bytes', limit: 9 } }
  })
  expect(failureOf(await w.send([mention(), byPerson]))).toMatchObject({
    kind: 'invalid',
    mention: { mention: 1, why: 'gone' },
  })
})
