import { describe, expect, it } from 'vitest'
import type { Exchange } from '../src/exchange.ts'
import { stepOf, type Step } from '../src/step.ts'
import { RULES, walk, type Rules } from './world.ts'

/** Each rule of the model broken on its own: the property it is there for is the one that falls. */
const BROKEN: Readonly<Record<string, Readonly<{ falls: string; rules: Partial<Rules> }>>> = {
  'sends again what it does not know the fate of': {
    falls: 'OnceOnly',
    rules: {
      sendStep: (state, event) =>
        state === 'unknown' ? { state: 'sending', act: 'give' } : RULES.sendStep(state, event),
    },
  },
  'sends again after a fall': {
    falls: 'OnceOnly',
    rules: {
      sendStep: (state, event) =>
        event.kind === 'restarted'
          ? { state: 'sending', act: 'give' }
          : RULES.sendStep(state, event),
    },
  },
  'keeps the draft when the person takes over': {
    falls: 'QuietOnceTakenOver',
    rules: {
      stepOf: (now, event) => without(stepOf(now, event)),
      clearToSend: (now, by) => RULES.clearToSend({ ...now, state: 'talking' }, by),
    },
  },
  'answers old words': {
    falls: 'NeverBehind',
    rules: { clearToSend: (now, by) => RULES.clearToSend(now, { ...by, unseen: false }) },
  },
  'drops what it saw while the person talked': {
    falls: 'NothingLost',
    rules: {
      stepOf: (now, event) => {
        const step = stepOf(now, event)
        return event.kind === 'colleague' && now.state === 'taken'
          ? { kind: 'stays', along: { void: false, word: 'drop', tells: null } }
          : step
      },
    },
  },
  'goes on with a question of the person without showing it': {
    falls: 'FollowUpWasShown',
    rules: { shown: (_home, lets) => !lets },
  },
  'takes the press of an old card for the new draft': {
    falls: 'OldCardOpensNothing',
    rules: { oldCard: 'lets-the-next' },
  },
  'lets a colleague back into the conversation of the person': {
    falls: 'AskedOnlyByMe',
    rules: {
      stepOf(now, event) {
        const step = stepOf(now, event)
        const comesAgain = event.kind === 'colleague' && now.state === 'over'
        return comesAgain && step.kind === 'to'
          ? { ...step, next: { ...step.next, home: now.home } }
          : step
      },
    },
  },
  'answers for the person after the brief is gone': {
    falls: 'OnlyInMyName',
    rules: {
      stepOf: (now, event) =>
        event.kind === 'brief-gone'
          ? still
          : stepOf(now, 'brief' in event ? { ...event, brief: true } : event),
    },
  },
}
const still: Step = { kind: 'stays', along: { void: false, word: 'drop', tells: null } }
const without = (step: Step): Step =>
  step.kind === 'barred' ? step : { ...step, along: { ...step.along, void: false } }

describe('the world of ImExchange on the decisions of the source', () => {
  it('holds every property to its end', () => {
    const { found, states } = walk()
    expect(found).toBeNull()
    expect(states).toBeGreaterThan(1_000)
  })

  it.each(Object.entries(BROKEN))('sees it when the source %s', (_name, { falls, rules }) => {
    expect(walk({ ...RULES, ...rules }).found?.rule).toBe(falls)
  })
})

export type { Exchange }
