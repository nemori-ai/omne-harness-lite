import { describe, expect, it } from 'vitest'
import { NO_CONTRIBUTION, type DrbId, type Json } from '@omne-harness/drb-contract'
import { ASKER, ROLE, canvasWorld, pile } from './world.ts'

const DRB = 'drb_00000001' as DrbId

async function operationsOf(world: ReturnType<typeof canvasWorld>, ref = pile()) {
  const answer = await world.kind.operations(ref, ROLE, ASKER)
  if (answer.state !== 'supported') throw new Error(answer.reason)
  return (name: string, input: Json) =>
    answer.value.find(spec => spec.name === name)!.bind(input, ref.scope)
}

describe('recognising a pile', () => {
  it('finds a pile on the canvas of the asker, with the items on the canvas in it', async () => {
    const world = canvasWorld()
    expect(await world.kind.resolve(pile(), ASKER)).toEqual({
      state: 'found',
      title: 'Mood',
      describe: '画布上的 2 页',
    })
    expect(await world.kind.resolve(pile('p2'), ASKER)).toEqual({
      state: 'found',
      title: '1 页的一叠',
      describe: '在画布上',
    })
    expect(await world.kind.availability(pile(), ASKER)).toEqual({ state: 'ready' })
    expect(world.asked).toEqual([
      { tenant: 'tenant-1', subject: 'p1' },
      { tenant: 'tenant-1', subject: 'p1' },
      { tenant: 'tenant-1', subject: 'p1' },
    ])
  })

  it('answers not found alike for a pile not there (or scattered) and a canvas the asker may not read', async () => {
    const world = canvasWorld()
    const missing = {
      state: 'unavailable',
      reason: 'no such pile on the canvas, or you may not see it',
    }
    expect(await world.kind.resolve(pile('p9'), ASKER)).toEqual({ state: 'not-found' })
    expect(await world.kind.availability(pile('p9'), ASKER)).toEqual(missing)
    world.answers({ kind: 'denied' })
    expect(await world.kind.resolve(pile(), ASKER)).toEqual({ state: 'not-found' })
    expect(await world.kind.availability(pile(), ASKER)).toEqual(missing)
  })

  it('reads a member with a scope as naming nothing, and asks nobody', async () => {
    const world = canvasWorld()
    expect(await world.kind.resolve(pile('p1', 'x'), ASKER)).toEqual({ state: 'not-found' })
    expect(world.asked).toEqual([])
  })

  it('answers basis unavailable when the canvas cannot be read, does not take the request, or throws', async () => {
    const world = canvasWorld()
    const cases = [
      [{ kind: 'basis-unavailable' }, 'the canvas cannot be read now'],
      [{ kind: 'invalid', where: 'canvas' }, 'the canvas did not take the request (canvas)'],
      [new Error('boom'), 'the canvas could not be asked: boom'],
    ] as const
    for (const [answer, reason] of cases) {
      world.answers(answer)
      expect(await world.kind.resolve(pile(), ASKER)).toEqual({
        state: 'basis-unavailable',
        reason,
      })
      expect(await world.kind.availability(pile(), ASKER)).toEqual({
        state: 'basis-unavailable',
        reason,
      })
      await expect(world.kind.operations(pile(), ROLE, ASKER)).rejects.toThrow(reason)
    }
  })
})

describe('operations of a pile', () => {
  it('hands look, put-in and take-out to the Canvas tool, all with an inside effect', async () => {
    const answer = await canvasWorld().kind.operations(pile(), ROLE, ASKER)
    if (answer.state !== 'supported') throw new Error(answer.reason)
    expect(answer.value.map(spec => [spec.name, spec.target, spec.effect])).toEqual([
      ['look', { tool: 'Canvas', command: 'look' }, 'internal'],
      ['put-in', { tool: 'Canvas', command: 'pile' }, 'internal'],
      ['take-out', { tool: 'Canvas', command: 'arrange' }, 'internal'],
    ])
  })

  it('fills this pile into the arguments', async () => {
    const bind = await operationsOf(canvasWorld())
    expect([
      bind('look', {}),
      bind('put-in', { items: ['d'] }),
      bind('put-in', { items: ['c'], pile: 'p1' }),
      bind('take-out', { items: ['a', 'b'] }),
    ]).toEqual([
      { ok: true, arguments: {} },
      { ok: true, arguments: { pile: 'p1', items: ['d'] } },
      { ok: true, arguments: { pile: 'p1', items: ['c'] } },
      {
        ok: true,
        arguments: {
          items: [
            { item: 'a', pile: null },
            { item: 'b', pile: null },
          ],
        },
      },
    ])
  })

  it('refuses another pile, an item not in this pile, and input not of its shape', async () => {
    const bind = await operationsOf(canvasWorld())
    expect([
      bind('put-in', { items: ['d'], pile: 'p2' }),
      bind('take-out', { items: ['a'], pile: 'p2' }),
      bind('take-out', { items: ['a', 'c', 'e'] }),
      bind('put-in', { items: [] }),
      bind('put-in', { items: [1] }),
      bind('put-in', { items: ['d'], at: { x: 1, y: 1 } }),
      bind('look', { pile: 'p1' }),
      bind('put-in', 'd'),
    ]).toEqual([
      { ok: false, reason: 'this member is the pile p1; it names no other pile' },
      { ok: false, reason: 'this member is the pile p1; it names no other pile' },
      { ok: false, reason: 'not in the pile p1: c, e' },
      { ok: false, reason: 'items is a list of item ids, at least one' },
      { ok: false, reason: 'items is a list of item ids, at least one' },
      { ok: false, reason: 'no field at' },
      { ok: false, reason: 'look takes no fields' },
      { ok: false, reason: 'the input is an object of named fields' },
    ])
  })

  it('has no operations for a pile not found', async () => {
    expect(await canvasWorld().kind.operations(pile('p9'), ROLE, ASKER)).toEqual({
      state: 'unsupported',
      reason: 'no such pile on the canvas, or you may not see it',
    })
  })
})

describe('changes, what it brings and settling', () => {
  it('can be subscribed only when the source of pile changes is given, by the event of this pile', async () => {
    expect(await canvasWorld().kind.changes(pile(), ASKER)).toEqual({
      state: 'query-only',
      how: 'look reads it again',
    })
    const given = canvasWorld({ source: 'canvas', event: 'pile-changed' })
    expect(await given.kind.changes(pile(), ASKER)).toEqual({
      state: 'observable',
      source: 'canvas',
      filter: { event: 'pile-changed', pile: 'p1' },
      subscriptions: [{ type: 'pile-changed', scope: { kind: 'subject', equals: 'p1' } }],
      standing: { state: 'watching' },
    })
  })

  it('brings nothing to a session, has nothing to settle, and on waking says whether it could be read', async () => {
    const world = canvasWorld()
    expect(await world.kind.contributes(pile(), ASKER)).toEqual(NO_CONTRIBUTION)
    for (const event of ['sleep', 'release', 'delete'] as const)
      expect(await world.kind.settle(pile(), event, DRB, ASKER)).toEqual({ state: 'done' })
    expect(world.asked).toEqual([])
    expect(await world.kind.settle(pile(), 'wake', DRB, ASKER)).toEqual({
      state: 'done',
      verified: true,
    })
    world.answers({ kind: 'basis-unavailable' })
    expect(await world.kind.settle(pile(), 'wake', DRB, ASKER)).toEqual({
      state: 'done',
      verified: false,
      note: 'the canvas cannot be read now',
    })
  })
})
