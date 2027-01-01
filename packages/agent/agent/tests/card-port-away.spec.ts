import { describe, expect, it } from 'vitest'
import type {
  CardRoundId,
  Failure,
  LoopCard,
  LoopRecordRead,
  PassageId,
} from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { CardSteps } from '../src/engine/card-steps.ts'
import type { LoopDrive } from '../src/engine/drive.ts'
import { createScriptedDecisionCards } from '../src/testing/fixtures.ts'
import { evidence, execution } from './journal-support.ts'
import { alice } from './loop-support.ts'

const ROUND = 'round-1' as CardRoundId
const PASSAGE = 'passage-1' as PassageId
const CARD = { state: 'opened', call: 1, round: ROUND, passage: PASSAGE } as unknown as LoopCard
const READ = {
  entries: [{ kind: 'card-opened', round: ROUND, request: { original: evidence('ask') } }],
} as unknown as LoopRecordRead
const AWAY: Failure = { kind: 'unavailable', owner: 'agentDecisionCards', diagnostic: 'stopping' }

/** The card steps of a drive that only says what it is made to wait on. */
function stepsOn() {
  const cards = createScriptedDecisionCards<string>()
  const waits: Failure[] = []
  const drive = {
    deps: { cards: cards.port },
    access: alice,
    execution: execution(),
    authority: {},
    at: () => ({ ...alice, execution: execution() }),
    unless(failure: Failure) {
      waits.push(failure)
      return 'idle'
    },
  }
  const steps = new CardSteps(drive as unknown as LoopDrive<string, never>)
  return { cards, waits, steps }
}

describe('a round the card port cannot take now is a wait on that port, which the drive reports', () => {
  it('names what the port said, and hands over the round this process opened without looking it up', async () => {
    const { cards, waits, steps } = stepsOn()
    cards.present.always(async () => fail(AWAY))
    steps.opened(ROUND)
    for (let check = 0; check < 2; check += 1)
      expect(await steps.next(READ, {} as never, CARD)).toBe('idle')
    expect(waits).toEqual([AWAY, AWAY])
    expect(cards.present.calls).toHaveLength(2)
    expect(cards.lookup.calls).toHaveLength(0)
  })

  it('waits the same while the port does not know a round of another process, to show it or to withdraw it', async () => {
    const { cards, waits, steps } = stepsOn()
    cards.lookup.always(async () => succeed({ kind: 'unknown' }))
    expect(await steps.next(READ, {} as never, CARD)).toBe('idle')
    const view = { cards: [CARD] } as never
    expect(await steps.withdraw(READ, view, ROUND, 'cancelled')).toBe('idle')
    expect(waits).toMatchObject([{ kind: 'unavailable' }, { kind: 'unavailable' }])
    expect(cards.present.calls).toHaveLength(0)
    expect(cards.invalidate.calls).toHaveLength(0)
  })
})
