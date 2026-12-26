import { expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, fakePorts, kindsOf } from '@omne-harness/drb/testing'
import type { Actor, DrbId, Instant, Outcome } from '@omne-harness/drb-contract'
import { ASKER, asset, assetWorld } from './world.ts'

const AGENT: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-1' }
const valueOf = <T>(outcome: Outcome<T>): T => {
  if (outcome.kind !== 'done') throw new Error(`not done: ${JSON.stringify(outcome)}`)
  return outcome.value
}

it('works as members of a DRB: the capability goes into the layer, the object is managed through OmneExtensions', async () => {
  const world = assetWorld()
  const ports = fakePorts()
  const services = createDrbServices({
    store: createMemoryStore(),
    kinds: kindsOf({ asset: world.kind }),
    ports: ports.ports,
    clock: { now: () => '2026-11-30T10:00:00.000Z' as Instant },
    mint: () => 'drb_00000001' as DrbId,
    kindTimeoutMs: 200,
  })
  const made = valueOf(
    await services.manage.create(ASKER, AGENT, {
      title: 'Review',
      purpose: 'reviewing',
      scope: '',
      members: [
        { ref: asset('capability'), role: { name: 'reviewer', purpose: 'reviews' } },
        { ref: asset('object', 'skill:draft'), role: { name: 'draft', purpose: 'being written' } },
      ],
      request: 'r1',
    }),
  )
  const id = made.drb.id
  const [using] = made.drb.definition.members
  const shown = valueOf(await services.manage.show(ASKER, id)).members ?? []
  expect(
    shown.map(each => [
      each.availability,
      'unsupported' in each.operations
        ? each.operations.unsupported
        : each.operations.map(op => op.name),
    ]),
  ).toEqual([
    [{ state: 'ready' }, 'held as a capability: it is used, not managed, here'],
    [{ state: 'ready' }, ['show', 'impact', 'publish', 'enable', 'disable']],
  ])

  valueOf(
    await services.operate.do(ASKER, AGENT, {
      drb: id,
      operation: 'draft.enable',
      input: { id: 'e1' },
      request: null,
    }),
  )
  expect(ports.calls.map(call => [call.target, call.args])).toEqual([
    [
      { tool: 'OmneExtensions', command: 'enable' },
      { id: 'e1', category: 'skill', name: 'draft' },
    ],
  ])
  expect(
    await services.operate.do(ASKER, AGENT, {
      drb: id,
      operation: 'draft.show',
      input: { name: 'review' },
      request: null,
    }),
  ).toEqual({
    kind: 'refused',
    refusal: {
      code: 'out-of-scope',
      reason: 'this member is skill:draft; it names no other extension',
      next: 'give what this operation takes, as show lists its parameters, and stay within what this member covers',
    },
  })

  expect(valueOf(await services.selection.of(ASKER, id))).toEqual({
    state: 'usable',
    revision: 1,
    members: made.drb.definition.members.map(({ id: at, ref, role }, index) => ({
      from: [at],
      within: id,
      ref,
      role,
      gave: index === 0 ? { state: 'given', roots: [] } : { state: 'nothing' },
    })),
    roots: [],
    layer: [
      {
        key: 'asset:skill:review',
        source: { kind: 'asset', asset: 'skill:review' },
        from: [using!.id],
      },
    ],
  })
})
