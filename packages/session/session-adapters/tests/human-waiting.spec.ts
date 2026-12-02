import { it, expect } from 'vitest'
import {
  decodeActionId,
  decodeCardRoundId,
  decodePassageId,
  type ActionId,
  type DurableEvidence,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { scene, ok, operationId, evidence } from './fixtures/common-journal.ts'
import { append, askedOf, nextCall, read, type LoopScene } from './fixtures/loop-writes.ts'

const passage = ok(decodePassageId('startup-passage'))

type Place = Readonly<{ action: ActionId | null; point: string }>

/**
 * Opens a card round on the record at `place`, then presents `cards` and waits on them in one append,
 * as the engine does. An action's place is an act of a batch the record asked for first.
 */
async function present(
  s: LoopScene,
  name: string,
  place: Place,
  cards: readonly DurableEvidence[],
): Promise<void> {
  const call = nextCall(await read(s))
  const round = ok(decodeCardRoundId(`round-${name}`))
  const asked: LoopRecordEntry =
    place.action === null
      ? askedOf(call, name)
      : { kind: 'asked', call, target: { kind: 'act', actions: [place.action] }, request: null }
  ok(
    await append(s, `${name}-opened`, {
      append: [
        asked,
        { kind: 'card-opened', call, ...place, passage, round, request: { ask: 'Choose' } },
      ],
    }),
  )
  const wait = { kind: 'human' as const, passage, cards }
  ok(
    await append(s, `${name}-presented`, {
      append: [{ kind: 'card-presented', round, cards }],
      events: [{ kind: 'waiting', waits: [wait] }],
    }),
  )
}

const ACTIONLESS: Place = { action: null, point: 'execution_started' }

it('registers the actionless cards a loop record presented, kept through later appends', async () => {
  const s = await scene('human-pending')
  const { backend, access, execution } = s
  await present(s, 'pending', ACTIONLESS, [evidence('card-1')])
  ok(await append(s, 'later', { append: [askedOf(nextCall(await read(s)), 'later')] }))
  const input = { ...access, execution, sequence: '1', operation: operationId('interpret-human') }
  ok(await backend.controls.interpret(input))
  expect(ok(await backend.transactions.readWork(access)).waiting).toEqual([
    {
      kind: 'extension-passage',
      passage,
      position: 'execution_started',
      members: [{ card: evidence('card-1'), decision: null }],
    },
  ])
  const count = backend.controls.entriesOf(access.tenant, access.session).length
  ok(await backend.controls.interpret(input))
  expect(backend.controls.entriesOf(access.tenant, access.session)).toHaveLength(count)
})

it('does not take a later answer of the card into the waiting it registered', async () => {
  const s = await scene('human-rounds')
  await present(s, 'answered', ACTIONLESS, [evidence('card-1'), evidence('card-2')])
  const round = ok(decodeCardRoundId('round-answered'))
  ok(
    await append(s, 'later-response', {
      append: [{ kind: 'card-answered', round, answer: { chosen: 'yes' } }],
    }),
  )
  ok(
    await s.backend.controls.interpret({
      ...s.access,
      execution: s.execution,
      sequence: '1',
      operation: operationId('original'),
    }),
  )
  expect(ok(await s.backend.transactions.readWork(s.access)).waiting).toMatchObject([
    {
      kind: 'extension-passage',
      members: [
        { card: evidence('card-1'), decision: null },
        { card: evidence('card-2'), decision: null },
      ],
    },
  ])
})

it('uses extension-batch for a card asked before an action, retaining the action', async () => {
  const s = await scene('human-action'),
    action = ok(decodeActionId('action'))
  await present(s, 'action', { action, point: 'before_action' }, [evidence('card-1')])
  ok(
    await s.backend.controls.interpret({
      ...s.access,
      execution: s.execution,
      sequence: '1',
      operation: operationId('original'),
    }),
  )
  expect(ok(await s.backend.transactions.readWork(s.access)).waiting).toMatchObject([
    {
      kind: 'extension-batch',
      position: 'before_action',
      members: [{ action, card: evidence('card-1'), decision: null }],
    },
  ])
})

for (const loss of ['temporary', 'permanent'] as const)
  it(`does not fabricate a waiting interpretation when original material is ${loss}`, async () => {
    const s = await scene(`human-${loss}`)
    await present(s, loss, ACTIONLESS, [evidence('card-1')])
    if (loss === 'temporary') s.view.controls.historyAvailable(s.execution, false)
    else s.view.controls.loseHumanMaterial(s.execution, '1')
    const root = s.view.controls.root(),
      input = {
        ...s.access,
        execution: s.execution,
        sequence: '1',
        operation: operationId('original'),
      }
    expect(await s.backend.controls.interpret(input)).toMatchObject({
      failure: { kind: loss === 'temporary' ? 'unavailable' : 'quarantined' },
    })
    expect(s.view.controls.root()).toBe(root)
    if (loss === 'temporary') {
      s.view.controls.historyAvailable(s.execution, true)
      ok(await s.backend.controls.interpret(input))
    } else
      expect(
        await s.view.loopJournal.loadLoop({ ...s.access, execution: s.execution }),
      ).toMatchObject({ failure: { kind: 'unavailable' } })
  })
