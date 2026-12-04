// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData, LoopRecordEntry } from '@omne-harness/agent-contract'
import { appendedTo, fedInline, openLoop } from './loop-world.ts'
import { replyText, type ToolStep, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const BACKGROUND = 'test.background-outcome'
const said = (out: string) => ({ to: 'end', set: { out: `'${out}'` } })
// A finish is vetoed while the session holds input not taken: the loop takes the rest, then finishes.
const finish = { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'rest', back: 'budget' } } }
const rest = { kind: 'take', exits: { taken: { to: 'end', back: 'budget' } } }

/** Takes the first input, starts a call it does not wait for, then takes what the named sources bring. */
const detached = (collect: Readonly<Record<string, LoopData>>) =>
  ({
    start: 'take',
    vars: { out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'build' } } },
      build: {
        kind: 'tool',
        name: '"read_file"',
        arguments: '{"path": "README.md"}',
        detach: true,
        exits: {
          backgrounded: { to: 'collect' },
          failed: said('failed'),
          blocked: said('blocked'),
        },
      },
      collect: {
        kind: 'take',
        wait: [BACKGROUND],
        ...collect,
        exits: { taken: said('taken'), unreachable: said('unreachable') },
      },
      end: finish,
      rest,
    },
  }) as LoopData

async function ran(graph: LoopData, tool: (index: number) => ToolStep, name: string) {
  const w = await openLoop(worlds, graph, {
    model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' as const }),
    tool,
  })
  const landed = appendedTo(w)
  await w.createSession(`loop-detach-${name}`)
  await w.accept('in-1', 'go')
  return { w, landed }
}

const reply = async (w: W2World) => JSON.stringify(await w.modelView())
const ended = (w: W2World) => w.until(() => w.endedRuns().length === 1, 30_000)
const askedOf = (landed: readonly LoopRecordEntry[], call: number) =>
  landed.find(entry => entry.kind === 'asked' && entry.call === call)

describe('a node that does not wait for its call (C209, AG-60)', () => {
  it('leaves by backgrounded with the call; the outcome comes back once, as an input with its source, call and ending', async () => {
    const done = Promise.withResolvers<void>()
    const { w, landed } = await ran(
      detached({}),
      () => ({ content: [replyText('built', 'built')], hold: done.promise }),
      'outcome',
    )
    await w.until(() => fedInline(landed, 2).length === 1, 20_000)
    done.resolve()
    await ended(w)
    await w.until(() => fedInline(landed, 3).length === 1, 20_000)

    expect(w.toolRequests.map(request => request.mode)).toEqual(['background'])
    expect(askedOf(landed, 2)).toMatchObject({ target: { kind: 'tool', action: 'loop-detach-2' } })
    const [backgrounded] = fedInline(landed, 2) as [{ backgrounded: { call: string } }]
    const { call } = backgrounded.backgrounded
    expect(fedInline(landed, 3)).toMatchObject([
      { inputs: [{ source: BACKGROUND, background: { call, ended: 'completed' }, media: [] }] },
    ])
    expect(landed.filter(entry => entry.kind === 'fed' && entry.call === 2)).toHaveLength(1)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(await reply(w)).toContain('taken')
  })

  it('fails, with why, when the callee takes no call in the background', async () => {
    const refused = { kind: 'invalid', field: 'request.mode', reason: 'background-not-allowed' }
    const { w, landed } = await ran(
      detached({}),
      () => ({ content: [], refused: refused as ToolStep['refused'] & object }),
      'refused',
    )
    await ended(w)

    expect(await reply(w)).toContain('failed')
    expect(JSON.stringify(landed.filter(entry => entry.kind === 'fed'))).toContain(
      'background-not-allowed',
    )
  })
})

describe('a take that waits for named sources (AG-61, AG-62, SE-46)', () => {
  it('takes the head of the queue once one of theirs is queued, though the head is of another source', async () => {
    const done = Promise.withResolvers<void>()
    const { w, landed } = await ran(
      detached({ most: 1 }),
      () => ({ content: [replyText('built', 'built')], hold: done.promise }),
      'head',
    )
    await w.until(() => fedInline(landed, 2).length === 1, 20_000)
    await w.accept('in-2', 'and this')
    done.resolve()
    await ended(w)
    await w.until(() => fedInline(landed, 3).length === 1, 20_000)

    expect(fedInline(landed, 3)).toMatchObject([{ inputs: [{ text: 'and this' }] }])
    const [taken] = fedInline(landed, 3) as [{ inputs: readonly { source: string }[] }]
    expect(taken.inputs.map(input => input.source)).not.toContain(BACKGROUND)
  })

  it('leaves by unreachable, taking nothing, when no call of the session is in the background', async () => {
    const waiting = {
      start: 'take',
      vars: { out: null },
      nodes: {
        take: { kind: 'take', exits: { taken: { to: 'collect' } } },
        collect: {
          kind: 'take',
          wait: [BACKGROUND],
          exits: { taken: said('taken'), unreachable: said('unreachable') },
        },
        end: finish,
        rest,
      },
    } as LoopData
    const { w, landed } = await ran(waiting, () => ({ content: [] }), 'unreachable')
    await ended(w)
    await w.until(() => fedInline(landed, 2).length === 1, 20_000)

    expect(fedInline(landed, 2)).toEqual([{ unreachable: true }])
    expect(await reply(w)).toContain('unreachable')
  })
})
