// @module-tag slow
// What an agent writes down as asked is held against what the person said, and it reads their words in the answer to its own call.
import { expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { decisionOf, type AskedDecision } from '../../support/decisions-script.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolResults } from '../../support/release-tree.ts'
import { endedRuns, sendInput } from '../authorization/release-flow-support.ts'
import { agentThat, records } from './journey.ts'

const RULE = '没叫你动手就先别动手，每一处都这样'
const HELD = 'hold R1 against what they said'

/** Every ask that is to change something goes against W1; while `away`, nothing is answered. */
const weighing =
  (script: GatewayScript, asked: AskedDecision[], away: () => boolean): GatewayScript =>
  request => {
    const ask = decisionOf(request)
    if (ask === null) return script(request)
    asked.push(ask)
    const contentType = 'application/json'
    if (away()) return { status: 400, contentType, body: '{"error":{"message":"no","code":400}}' }
    const answers = Object.fromEntries(
      Object.entries(ask.questions).map(([id, { instructions }]) => {
        const acts = JSON.stringify(instructions).includes('改掉')
        const probabilities = acts ? { fits: 0.4, W1: 0.6 } : { fits: 0.97, W1: 0.03 }
        return [id, { type: 'choice', choice: acts ? 'W1' : 'fits', probabilities }]
      }),
    )
    const usage = { input_tokens: 1, output_tokens: 1, cost: 0 }
    const body = JSON.stringify({ model: ask.model, provider: 'X', answers, usage })
    return { status: 200, contentType, body }
  }

it(
  'an ask that does what the person said to wait with is told their words at once, to come back to them asks nobody, and where no model answers the book is kept all the same',
  { timeout: 240_000 },
  async () => {
    const asked: AskedDecision[] = []
    let away = false
    const { script } = agentThat([
      [],
      [records('call-acts', { words: ['W1', 'W2'], asks: ['改掉第二处'] })],
      [
        records('call-right', {
          words: ['W1'],
          changes: [{ ask: 'R1', says: '只看第二处，先不动手', looser: true }],
        }),
      ],
      [],
      [],
      [records('call-away', { words: 'new', asks: ['改掉第三处'] })],
      [],
      [],
      [],
    ])
    const gateway = weighing(script, asked, () => away)
    await onReleaseTree({ script: gateway, permission: 'bypass-permissions' }, async tree => {
      const session = await tree.startSession(RULE, 'general-purpose')
      await endedRuns(tree, session, 1)
      expect(asked).toEqual([])
      const where = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
      const opened = await tree.clients.longRun['open-line']({ ...where, operation: 'op-1' })
      expect(opened.outcome).toBe('succeeded')

      await sendInput(tree, session, '下一处')
      const results = toolResults(await endedRuns(tree, session, 2))
      const [acts, right] = results.filter(text => text.includes('done LongRun record'))
      expect(acts).toContain(HELD)
      expect(acts).toContain(RULE)
      expect(right).not.toContain('hold R1')
      expect(right).toContain('R1 is with you (wording 2): 只看第二处，先不动手')
      expect(right).not.toContain('with the person')
      expect(asked.map(({ model, state }) => [model, state])).toEqual(
        Array.from({ length: 3 }, () => [
          'typesafe/jev-1.16',
          { said: { W1: RULE, W2: '下一处' }, latest: 'W2' },
        ]),
      )

      away = true
      await sendInput(tree, session, '再下一处')
      const later = toolResults(await endedRuns(tree, session, 3)).join('\n')
      expect(later).toContain('R2 is with you: 改掉第三处')
      expect(later).not.toContain('hold R2')
    })
  },
)
