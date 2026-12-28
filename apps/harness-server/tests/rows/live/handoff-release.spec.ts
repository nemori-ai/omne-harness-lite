// @module-tag slow
// Starts the release tree with the live model open to the tenant and a double of the live upstream. On a call the
// person asks for work so long that the session hands it over to the next one half way. The call notices nothing: it
// is with the conversation, so what is said goes on reaching it, and the answer of the next session is spoken once.
import type { LegView } from '@omne-harness/live-contract'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { bodyOf, savedTenant } from '../../r9/support.ts'
import { historyOf, sse } from '../../support/release-tree.ts'
import {
  follow,
  lastView,
  legsOf,
  loginText,
  OFFER,
  TIMEOUT,
  withUpstream,
  within,
} from './support.ts'

const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADDING = 'memo '.repeat(8_000)
const STEPS = 24
const LONG = 'the long work is done'
const CHAT = 'Take your time, I am still here.'

/** The first errand takes a fixed number of long steps; anything asked after it is answered at once. */
function longErrand(requests: Asked[]): GatewayScript {
  return ({ asked }) => {
    requests.push(asked)
    const at = requests.length
    const working = at < STEPS
    const content = working
      ? `STEP ${String(at)}: ${PADDING}`
      : at === STEPS
        ? LONG
        : 'the short one too'
    const call = {
      index: 0,
      id: `call_${String(at)}`,
      type: 'function',
      function: { name: 'Ask', arguments: '{"command":"unknown-command","params":{}}' },
    }
    const serving = { model: asked.model, provider: 'Moonshot AI' }
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        { ...serving, choices: [{ delta: { content } }] },
        ...(working ? [{ ...serving, choices: [{ delta: { tool_calls: [call] } }] }] : []),
        { choices: [{ delta: {}, finish_reason: working ? 'tool_calls' : 'stop' }] },
      ]),
    }
  }
}

describe('a call whose session goes on in the next one, on the release tree', () => {
  it(
    'loses and repeats nothing: the next session knows of the call and its answer is spoken for the errand it settles',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      const requests: Asked[] = []
      const options = {
        script: longErrand(requests),
        permission: 'bypass-permissions',
        compactionTriggerPercent: '20',
        unacknowledgedResults: 8,
        extraHistoryKinds: ['session.handed-off', 'session.opened'],
        rowConfig: { 'context-compaction': { handoff: { distortionThreshold: 0.99, steps: 8 } } },
      } as const
      await withUpstream(options, async (tree, upstream) => {
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'moonshotai/kimi-k2.7-code',
        ])
        const session = String(bodyOf(created)['session'])
        const tenant = savedTenant(tree.home)
        const login = await loginText(tree)
        const legs = legsOf(tree)
        const given = await legs.offer({ tenant, session, login, request: 'r1', offer: OFFER })
        const seen = follow(legs, tenant, login, (given as { view: LegView }).view.leg)
        await within(
          'the call open',
          () => lastView(seen),
          view => view?.state === 'connected',
        )
        const { id } = upstream.made()[0]!
        const said = (kind: string) =>
          upstream
            .made()[0]!
            .heard.filter(message => message['type'] === kind)
            .map(each => [each['delegation_id'], String(each['content'])])

        await upstream.speak(id, 'caller', [
          { text: 'Do the long work to its end.', startMs: 0, endMs: 900, probability: 0 },
        ])
        const errand = (name: string, at: number) =>
          upstream.say(id, {
            type: 'session.delegation.created',
            offset_ms: at,
            delegation: { id: name },
          })
        errand('d1', 950)
        await within(
          'the work under way',
          () => requests.length,
          count => count > 3,
        )
        await upstream.speak(id, 'caller', [
          { text: CHAT, startMs: 2000, endMs: 2900, probability: 0 },
        ])
        const answers = await within(
          'the answer of the long work spoken',
          () => said('session.commentary.append'),
          heard => heard.length > 0,
          300_000,
        )
        expect(answers).toEqual([['d1', LONG]])

        const entries = await historyOf(tree, session)
        const kinds = entries.map(({ kind }) => kind)
        expect(kinds).toContain('session.opened')
        const next = requests.findIndex(asked => asked.mentions(BATON))
        expect(next).toBeGreaterThan(3)
        expect(requests[next]?.transcript).toContain('live.call')
        const chats = entries.filter(
          ({ kind, payload }) =>
            kind === 'intake.routed' && JSON.stringify(payload).includes(`"text":"${CHAT}"`),
        )
        expect(chats).toHaveLength(1)
        expect(requests.some(asked => asked.transcript.includes(CHAT))).toBe(true)

        await upstream.speak(id, 'caller', [
          { text: 'And one short thing.', startMs: 9000, endMs: 9900, probability: 0 },
        ])
        errand('d2', 9950)
        const both = await within(
          'the answer of the second errand spoken',
          () => said('session.commentary.append'),
          heard => heard.length > 1,
        )
        expect(both).toEqual([
          ['d1', LONG],
          ['d2', 'the short one too'],
        ])
        expect(lastView(seen)?.state).toBe('connected')
      })
    },
  )
})
