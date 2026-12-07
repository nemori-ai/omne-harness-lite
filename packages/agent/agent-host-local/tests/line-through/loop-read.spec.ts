// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type {
  LoopContextRead,
  LoopContextReads,
  LoopData,
  LoopMedia,
  LoopMediaAnswer,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { appendedTo, fedInline, openLoop } from './loop-world.ts'
import { replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const said = (out: string) => ({ to: 'end', set: { out: `'${out}'` } })
const finish = { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } }
const REF = {
  storage: 'local',
  key: 'k-1',
  mediaType: 'application/pdf',
  bytes: '12',
  digest: 'sha256:aa',
}

/** Takes the input, then reads once through the node under test and says which way it left. */
const reading = (node: Readonly<Record<string, LoopData>>, outcomes: readonly string[]) =>
  ({
    start: 'take',
    vars: { out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'read' } } },
      read: { ...node, exits: Object.fromEntries(outcomes.map(name => [name, said(name)])) },
      end: finish,
    },
  }) as LoopData

const context = reading({ kind: 'runtime_context', blocks: '["workspace"]' }, [
  'read',
  'refused',
  'unavailable',
])
const media = (as: string) =>
  reading({ kind: 'media', ref: JSON.stringify(REF), as }, ['result', 'failed', 'blocked'])

async function ran(graph: LoopData, name: string, given: Partial<Parameters<typeof openLoop>[2]>) {
  const w = await openLoop(worlds, graph, {
    model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' as const }),
    tool: () => ({ content: [] }),
    ...given,
  })
  const landed = appendedTo(w)
  await w.createSession(`loop-read-${name}`)
  await w.accept('in-1', 'go')
  await w.until(() => w.endedRuns().length === 1, 30_000)
  return { w, landed }
}

const reply = async (w: W2World) => JSON.stringify(await w.modelView())
const recorded = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry =>
    (entry.kind === 'asked' || entry.kind === 'issued' || entry.kind === 'blocked') &&
    entry.call === 2
      ? [[entry.kind, entry.target]]
      : [],
  )

function contextReads(answer: LoopContextRead) {
  const asked: Parameters<LoopContextReads<unknown>['read']>[0][] = []
  const port: LoopContextReads<unknown> = {
    read: async input => {
      asked.push(input)
      return succeed(answer)
    },
  }
  return { asked, port }
}

function mediaReads(answer: LoopMediaAnswer) {
  const asked: Parameters<LoopMedia<unknown>['represent']>[0][] = []
  const port: LoopMedia<unknown> = {
    represent: async input => {
      asked.push(input)
      return succeed(answer)
    },
  }
  return { asked, port }
}

describe('a runtime_context node (C215)', () => {
  it('reads the named blocks once, with the execution, and records what it read; the drive reads the record after', async () => {
    const { asked, port } = contextReads({
      kind: 'read',
      values: { workspace: 'w-1' },
      missing: [],
    })
    const { w, landed } = await ran(context, 'read', { contextReads: port })

    expect(fedInline(landed, 2)).toEqual([{ values: { workspace: 'w-1' }, missing: [] }])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ blocks: ['workspace'], execution: expect.any(String) })
    expect(recorded(landed)).toEqual([
      ['asked', { kind: 'read', from: 'runtime_context', action: 'loop-read-2' }],
    ])
    expect(await reply(w)).toContain('read')
  })

  it('reads none of them when one is missing, and says which and why', async () => {
    const missing = [{ block: 'workspace', cause: 'no-value' }]
    const { port } = contextReads({ kind: 'read', values: {}, missing })
    const { landed } = await ran(context, 'missing', { contextReads: port })

    expect(fedInline(landed, 2)).toEqual([{ values: {}, missing }])
  })

  it('leaves by refused with the reason when the read is refused', async () => {
    const { port } = contextReads({ kind: 'refused', reason: 'unauthorized' })
    const { w, landed } = await ran(context, 'refused', { contextReads: port })

    expect(fedInline(landed, 2)).toEqual([{ refused: 'unauthorized' }])
    expect(await reply(w)).toContain('refused')
  })

  it('leaves by unavailable, not by an empty read, when the basis is unknown or no reader is assembled', async () => {
    const { port } = contextReads({ kind: 'unavailable', reason: 'eligibility-unknown' })
    const unknown = await ran(context, 'unknown', { contextReads: port })
    const none = await ran(context, 'none', {})

    expect(fedInline(unknown.landed, 2)).toEqual([{ unavailable: 'eligibility-unknown' }])
    expect(fedInline(none.landed, 2)).toEqual([
      { unavailable: 'no reader of the runtime context is assembled' },
    ])
    expect(await reply(none.w)).toContain('unavailable')
  })
})

describe('a media node (C215)', () => {
  it('reads the reference as the node asks and leaves by result with what came back', async () => {
    const { asked, port } = mediaReads({ kind: 'result', data: { as: 'text', text: 'the text' } })
    const { w, landed } = await ran(media('text'), 'text', { media: port })

    expect(asked).toMatchObject([{ ref: REF, as: 'text' }])
    expect(fedInline(landed, 2)).toEqual([{ ok: true, data: { as: 'text', text: 'the text' } }])
    expect(await reply(w)).toContain('result')
  })

  it('fails with the reason when the reference reads nothing, as one of another tenant does', async () => {
    const { port } = mediaReads({ kind: 'failed', reason: 'invalid-reference' })
    const { w, landed } = await ran(media('original'), 'other', { media: port })

    expect(fedInline(landed, 2)).toEqual([{ ok: false, text: 'invalid-reference' }])
    expect(await reply(w)).toContain('failed')
  })

  it('is blocked when no reader of media is assembled', async () => {
    const { w, landed } = await ran(media('original'), 'blocked', {})

    expect(recorded(landed).map(([kind]) => kind)).toEqual(['asked', 'blocked'])
    expect(await reply(w)).toContain('blocked')
  })
})
