import { expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, fakePorts, kindsOf } from '@omne-harness/drb/testing'
import type { Actor, DrbId, Instant, Outcome } from '@omne-harness/drb-contract'
import { ASKER, canvasWorld, pile } from './world.ts'

const AGENT: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-1' }
const valueOf = <T>(outcome: Outcome<T>): T => {
  if (outcome.kind !== 'done') throw new Error(`not done: ${JSON.stringify(outcome)}`)
  return outcome.value
}

it('works as a member of a DRB: shown usable, put-in bound to this pile, nothing brought to a session', async () => {
  const world = canvasWorld()
  const ports = fakePorts()
  const services = createDrbServices({
    store: createMemoryStore(),
    kinds: kindsOf({ 'canvas.pile': world.kind }),
    ports: ports.ports,
    clock: { now: () => '2026-11-30T10:00:00.000Z' as Instant },
    mint: () => 'drb_00000001' as DrbId,
    kindTimeoutMs: 200,
  })
  const made = valueOf(
    await services.manage.create(ASKER, AGENT, {
      title: 'Mood',
      purpose: 'pictures',
      scope: '',
      members: [{ ref: pile(), role: { name: 'board', purpose: 'the board' } }],
      request: 'r1',
    }),
  )
  const id = made.drb.id
  const shown = valueOf(await services.manage.show(ASKER, id)).members ?? []
  expect(
    shown.map(each => [
      each.availability,
      'unsupported' in each.operations ? [] : each.operations.map(op => op.name),
      each.changes,
    ]),
  ).toEqual([
    [
      { state: 'ready' },
      ['look', 'put-in', 'take-out'],
      { state: 'query-only', how: 'look reads it again' },
    ],
  ])

  valueOf(
    await services.operate.do(ASKER, AGENT, {
      drb: id,
      operation: 'board.put-in',
      input: { items: ['d'] },
      request: null,
    }),
  )
  expect(ports.calls.map(call => [call.target, call.args])).toEqual([
    [
      { tool: 'Canvas', command: 'pile' },
      { pile: 'p1', items: ['d'] },
    ],
  ])
  expect(
    await services.operate.do(ASKER, AGENT, {
      drb: id,
      operation: 'board.take-out',
      input: { items: ['c'] },
      request: null,
    }),
  ).toEqual({
    kind: 'refused',
    refusal: {
      code: 'out-of-scope',
      reason: 'not in the pile p1: c',
      next: 'give what this operation takes, as show lists its parameters, and stay within what this member covers',
    },
  })

  expect(valueOf(await services.selection.of(ASKER, id))).toEqual({
    state: 'usable',
    revision: 1,
    members: [expect.objectContaining({ gave: { state: 'nothing' } })],
    roots: [],
    layer: [],
  })
})
