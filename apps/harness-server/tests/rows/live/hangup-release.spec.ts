// @module-tag slow
// The person says goodbye on a call of the release tree (C503): the call is made with the questions of the loop live,
// the double answers the deltas of both sides, the loop asks the call to end, the double closes and the loop selects
// back. Nobody presses hang up.
import type { LegView } from '@omne-harness/live-contract'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { historyOf } from '../../support/release-tree.ts'
import {
  createSession,
  follow,
  lastView,
  legsOf,
  loginText,
  OFFER,
  selectionOf,
  textOnly,
  TIMEOUT,
  withUpstream,
  within,
} from './support.ts'

const INPUT = 'session.input_transcript.delta'
const OUTPUT = 'session.output_transcript.delta'

describe('a call on the release tree that the person ends by saying goodbye (C503)', () => {
  it(
    'is made with closes and its guards on the caller and farewell on the model, ends once the person closes and the model has said a sentence after, ends its leg as completed, and the loop selects back',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        { script: textOnly, permission: 'bypass-permissions' },
        async (tree, upstream) => {
          const tenant = savedTenant(tree.home)
          const session = await createSession(tree, 'coding')
          const login = await loginText(tree)
          const legs = legsOf(tree)
          const given = await legs.offer({ tenant, session, login, request: 'r1', offer: OFFER })
          const leg = (given as { view: LegView }).view.leg
          const mine = follow(legs, tenant, login, leg)
          const [made] = await within('the made session', upstream.made, seen => seen.length > 0)
          if (made === undefined) throw new Error('no session was made')
          const triggers = (made.body as { session: { triggers: unknown } }).session.triggers
          expect(
            (
              triggers as readonly {
                type: string
                event_type: string
                decisions: { questions: { type: string; name: string }[] }
              }[]
            ).map(({ type, event_type, decisions }) => [
              type,
              event_type,
              decisions.questions.map(question => [question.type, question.name]),
            ]),
          ).toEqual([
            [
              'decisions',
              INPUT,
              ['asks', 'other_end', 'quote', 'later', 'keep', 'closes'].map(name => [
                'predicate',
                name,
              ]),
            ],
            ['decisions', OUTPUT, [['predicate', 'farewell']]],
          ])
          await within(
            'connected',
            () => lastView(mine),
            view => view?.state === 'connected',
          )
          await upstream.speak(made.id, 'caller', [
            { text: '好的，', startMs: 1000, endMs: 1200, probability: 0.1 },
            { text: '再见。', startMs: 1200, endMs: 1400, probability: 0, by: { closes: 1 } },
          ])
          await upstream.speak(made.id, 'model', [
            { text: '好，', startMs: 1500, endMs: 1700, probability: 0.2 },
            { text: '再见。', startMs: 1700, endMs: 1900, probability: 0.97 },
          ])
          const ended = await within(
            'the leg ended',
            () => lastView(mine),
            view => view?.state === 'ended',
          )
          expect(ended).toEqual({
            leg,
            state: 'ended',
            reason: { kind: 'call-closed', outcome: 'completed' },
          })
          await within(
            'the loop selected back',
            () => selectionOf(tree, session),
            loop => loop === null,
          )
          const [after] = upstream.made()
          expect(after?.heard.filter(message => message['type'] === 'session.close')).toHaveLength(
            1,
          )
          const frames = (await historyOf(tree, session)).flatMap(entry => {
            if (entry.kind !== 'intake.routed') return []
            const { source, frame } = entry.payload as {
              source: { name: string }
              frame?: { kind: string }
            }
            return frame?.kind === 'answer' ? [source.name] : []
          })
          expect(frames).toEqual(['session.live-call', 'session.live-call'])
        },
      )
    },
  )
})
