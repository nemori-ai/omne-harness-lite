// @module-tag slow
import type { LegView } from '@omne-harness/live-contract'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, type ReleaseTree } from '../../support/release-tree.ts'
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

async function enableOpenAiLiveAndDecisions(tree: ReleaseTree): Promise<void> {
  const tenant = tenantOf(savedTenant(tree.home))
  const owner = { kind: 'asset', category: 'model-provider', name: 'openai' } as const
  const current = await tree.clients.assets['describe-setting']({
    tenant,
    owner,
    item: 'model-switches',
  })
  if (current.outcome !== 'succeeded') throw new Error(`describe: ${current.outcome}`)
  const written = await tree.clients.assets['set-setting']({
    tenant,
    owner,
    item: 'model-switches',
    operation: `model-switches-${current.body.item.revision}-live-and-decisions`,
    expectedRevision: current.body.item.revision,
    value: {
      kind: 'ordinary',
      value: {
        kind: 'object',
        entries: [
          {
            key: 'live',
            value: {
              kind: 'object',
              entries: [{ key: 'gpt-live-1.1', value: { kind: 'boolean', value: true } }],
            },
          },
          {
            key: 'decisions',
            value: {
              kind: 'object',
              entries: [{ key: 'gpt-6-luna', value: { kind: 'boolean', value: true } }],
            },
          },
        ],
      } as never,
    },
  })
  expect(written).toMatchObject({ outcome: 'succeeded' })
}

describe('a call on the release tree that the person ends by saying goodbye (C503)', () => {
  it(
    'registers the 5+1 stream triggers, falls back cleanly when no decisions judge answers, and vetoes or ratifies via gpt-6-luna when enabled',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        { script: textOnly, permission: 'bypass-permissions', unacknowledgedResults: 4 },
        async (tree, upstream) => {
          const tenant = savedTenant(tree.home)
          const login = await loginText(tree)
          const legs = legsOf(tree)

          const fallbackSession = await createSession(tree, 'general-purpose')
          const firstOffer = await legs.offer({
            tenant,
            session: fallbackSession,
            login,
            request: 'r1',
            offer: OFFER,
          })
          const firstLeg = (firstOffer as { view: LegView }).view.leg
          const firstViews = follow(legs, tenant, login, firstLeg)
          const [firstMade] = await within(
            'the first made session',
            upstream.made,
            s => s.length > 0,
          )
          if (firstMade === undefined) throw new Error('no session was made')
          const triggers = (firstMade.body as { session: { triggers: unknown } }).session.triggers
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
              ['asks', 'other_end', 'later', 'closes', 'done'].map(name => ['predicate', name]),
            ],
            ['decisions', OUTPUT, ['lets_go', 'handed', 'balked'].map(name => ['predicate', name])],
          ])
          await within(
            'first leg connected',
            () => lastView(firstViews),
            view => view?.state === 'connected',
          )
          await upstream.speak(firstMade.id, 'caller', [
            { text: '好的，', startMs: 1000, endMs: 1200, probability: 0.1 },
            { text: '再见。', startMs: 1200, endMs: 1400, probability: 0, by: { closes: 1 } },
          ])
          await upstream.speak(firstMade.id, 'model', [
            { text: '好，', startMs: 1500, endMs: 1700, probability: 0, by: { lets_go: 0.2 } },
            { text: '再见。', startMs: 1700, endMs: 1900, probability: 0, by: { lets_go: 0.97 } },
          ])
          const firstEnded = await within(
            'the fallback leg ended',
            () => lastView(firstViews),
            view => view?.state === 'ended',
          )
          expect(firstEnded).toEqual({
            leg: firstLeg,
            state: 'ended',
            reason: { kind: 'call-closed', outcome: 'completed' },
          })
          await within(
            'the fallback loop selected back',
            () => selectionOf(tree, fallbackSession),
            loop => loop === null,
          )
          const [firstAfter] = upstream.made()
          expect(
            firstAfter?.heard.filter(message => message['type'] === 'session.close'),
          ).toHaveLength(1)
          const frames = (await historyOf(tree, fallbackSession)).flatMap(entry => {
            if (entry.kind !== 'intake.routed') return []
            const { source, frame } = entry.payload as {
              source: { name: string }
              frame?: { kind: string }
            }
            return frame?.kind === 'answer' ? [source.name] : []
          })
          expect(frames).toEqual(['session.live-call', 'session.live-call'])

          await enableOpenAiLiveAndDecisions(tree)
          const extractData = (input: unknown): Record<string, unknown> => {
            const first = Array.isArray(input)
              ? (input[0] as { content?: { data?: unknown }[] })
              : undefined
            return (first?.content?.[0]?.data ?? {}) as Record<string, unknown>
          }
          const asksWork = (ask: { questions: readonly unknown[] }) =>
            ask.questions.some(question => (question as { name?: string }).name === 'work')
          // The judge of each sentence is asked too; these sentences are goodbyes, which talking handles.
          const exchanges = () => upstream.decided().filter(ask => !asksWork(ask))
          upstream.onDecide(ask => {
            if (asksWork(ask))
              return {
                answers: [
                  {
                    type: 'choice',
                    name: 'work',
                    choice: 'talk_handles',
                    probabilities: [
                      { value: 'needs_worker', probability: 0.02 },
                      { value: 'talk_handles', probability: 0.98 },
                    ],
                  },
                ],
              }
            const state = extractData(ask.input)
            const isPreclose = String(state['caller_latest'] ?? '').includes('古镇')
            return isPreclose
              ? {
                  answers: [
                    {
                      type: 'choice',
                      name: 'exchange',
                      choice: 'ongoing_task_or_substep',
                      probabilities: [
                        { value: 'ongoing_task_or_substep', probability: 0.96 },
                        { value: 'hold_quote_or_aside', probability: 0.01 },
                        { value: 'call_closing_complete', probability: 0.03 },
                      ],
                    },
                    { type: 'predicate', name: 'hang_now', probability: 0.02 },
                  ],
                }
              : {
                  answers: [
                    {
                      type: 'choice',
                      name: 'exchange',
                      choice: 'call_closing_complete',
                      probabilities: [
                        { value: 'ongoing_task_or_substep', probability: 0.02 },
                        { value: 'hold_quote_or_aside', probability: 0.01 },
                        { value: 'call_closing_complete', probability: 0.97 },
                      ],
                    },
                    { type: 'predicate', name: 'hang_now', probability: 0.95 },
                  ],
                }
          })

          const judgedSession = await createSession(tree, 'general-purpose')
          const secondOffer = await legs.offer({
            tenant,
            session: judgedSession,
            login,
            request: 'r2',
            offer: OFFER,
          })
          const secondLeg = (secondOffer as { view: LegView }).view.leg
          const secondViews = follow(legs, tenant, login, secondLeg)
          const madeList = await within(
            'the second made session',
            upstream.made,
            seen => seen.length > 1,
          )
          const secondMade = madeList[1]!
          await within(
            'second leg connected',
            () => lastView(secondViews),
            view => view?.state === 'connected',
          )

          await upstream.speak(secondMade.id, 'caller', [
            {
              text: '那就古镇吧，就这样。',
              startMs: 1000,
              endMs: 1500,
              probability: 0,
              by: { closes: 0.89 },
            },
          ])
          await upstream.speak(secondMade.id, 'model', [
            { text: '好。', startMs: 1600, endMs: 1800, probability: 0, by: { lets_go: 0.95 } },
          ])
          const firstDecisions = await within(
            'the preclose decision call',
            exchanges,
            seen => seen.length >= 1,
          )
          expect(firstDecisions[0]?.model).toBe('gpt-6-luna')
          expect(extractData(firstDecisions[0]?.input)).toMatchObject({
            caller_latest: '那就古镇吧，就这样。',
            assistant_reply: '好。',
          })
          await new Promise(resolve => setTimeout(resolve, 600))
          expect(lastView(secondViews)?.state).toBe('connected')

          await upstream.speak(secondMade.id, 'caller', [
            {
              text: '没别的事了，先挂了。',
              startMs: 4000,
              endMs: 4500,
              probability: 0,
              by: { closes: 0.35 },
            },
          ])
          await upstream.speak(secondMade.id, 'model', [
            {
              text: '好的，祝你旅途愉快。',
              startMs: 4600,
              endMs: 5200,
              probability: 0,
              by: { lets_go: 0.45 },
            },
          ])
          await within(
            'the closing ratification decision call',
            exchanges,
            seen => seen.length >= 2,
          )
          const secondEnded = await within(
            'the ratified leg ended',
            () => lastView(secondViews),
            view => view?.state === 'ended',
          )
          expect(secondEnded).toEqual({
            leg: secondLeg,
            state: 'ended',
            reason: { kind: 'call-closed', outcome: 'completed' },
          })
          await within(
            'the judged loop selected back',
            () => selectionOf(tree, judgedSession),
            loop => loop === null,
          )
        },
      )
    },
  )
})
