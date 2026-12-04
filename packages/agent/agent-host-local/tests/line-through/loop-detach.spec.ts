// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopCallDestinations, LoopData, LoopRecordEntry } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolInvocationRef } from '@omne-harness/tool-contract'
import { readToolInvocationRef } from '@omne-harness/tool-contract/provider'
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

async function ran(
  graph: LoopData,
  tool: (index: number) => ToolStep,
  name: string,
  destinations?: LoopCallDestinations<unknown>,
) {
  const w = await openLoop(worlds, graph, {
    model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' as const }),
    tool,
    ...(destinations === undefined ? {} : { destinations }),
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

  it('carries where the call went beside its reference, as the assembly tells it from the tool, arguments and call; asks again while it cannot tell', async () => {
    const done = Promise.withResolvers<void>()
    const asked: Parameters<LoopCallDestinations<unknown>['of']>[0][] = []
    const destinations: LoopCallDestinations<unknown> = {
      of: async input => {
        asked.push(input)
        return asked.length === 1
          ? fail({ kind: 'unavailable', owner: 'destinations', diagnostic: 'not yet' })
          : succeed({ went: `to ${input.call}` })
      },
    }
    const { w, landed } = await ran(
      detached({}),
      () => ({ content: [replyText('built', 'built')], hold: done.promise }),
      'destination',
      destinations,
    )
    await w.until(() => asked.length >= 1, 20_000)
    done.resolve()
    await ended(w)

    const [backgrounded] = fedInline(landed, 2) as [
      { backgrounded: { call: string; went: string } },
    ]
    const { call } = readToolInvocationRef(backgrounded.backgrounded.call as ToolInvocationRef)
    expect(backgrounded.backgrounded.went).toBe(`to ${call}`)
    expect(asked.map(({ tool, arguments: given }) => ({ tool, given }))).toEqual([
      { tool: 'read_file', given: { path: 'README.md' } },
      { tool: 'read_file', given: { path: 'README.md' } },
    ])
    expect(landed.filter(entry => entry.kind === 'fed' && entry.call === 2)).toHaveLength(1)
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
