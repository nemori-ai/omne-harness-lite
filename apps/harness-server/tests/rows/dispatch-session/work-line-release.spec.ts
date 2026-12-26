// @module-tag slow
import { expect, it } from 'vitest'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import type { GatewayScript } from '../../../src/lab/model-gateway/gateway.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { call, DISPATCHED, registryAs, reminders } from '../dispatch/release-support.ts'
import { FILED, misfiled } from '../../support/session-columns.ts'

const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADDING = 'memo '.repeat(8_000)
const REPORT = 'arrived after your call stopped waiting'
const TAKE_OVER = 'take the poster over'
const drb = (id: string, command: string, params: object) => ({
  id,
  tool: 'DRB',
  arguments: JSON.stringify({ command, intent: id, params }),
})

/** The agent follows a DRB, then fills its context until its session hands off; the successor lists its dispatches. It fills only once `dispatched` holds, and the dispatched agent answers only once `answers` does. */
function agentScript(dispatched: Promise<void>, answers: Promise<void>): GatewayScript {
  let steps = 0
  const calls = toolCallsByRequest(asked => {
    if (asked.mentions(DISPATCHED)) return []
    if (asked.mentions(BATON))
      return asked.answerTo('c_list') === undefined
        ? [call('c_list', 'list', { dispatch: 'started' })]
        : []
    steps += 1
    if (steps === 1) {
      const poster = { title: 'poster', purpose: 'a poster', scope: '', members: [] }
      return [drb('c_make', 'create', { ...poster, request: 'make', use: true })]
    }
    if (steps === 2) return [drb('c_follow', 'subscribe', {})]
    if (steps > 90) throw new Error('the long conversation did not hand off')
    const args = JSON.stringify({ command: 'unknown-command', params: {} })
    return [{ id: `c_fill_${String(steps)}`, tool: 'Ask', arguments: args }]
  })
  return async request => {
    const { asked } = request
    if (asked.mentions(DISPATCHED)) await answers
    else if (steps === 2) await dispatched
    const before = steps
    const { body, ...answer } = await calls(request)
    const serving = { model: asked.model, provider: 'Moonshot AI' }
    const said = {
      ...serving,
      choices: [{ delta: { content: `STEP ${String(steps)}: ${PADDING}` } }],
    }
    const text = steps > before ? `data: ${JSON.stringify(said)}\n\n` : ''
    return { ...answer, body: text + String(body).replace('"OpenAI"', '"Moonshot AI"') }
  }
}

const count = (entries: readonly Entry[], kind: string) =>
  entries.filter(entry => entry.kind === kind).length
const settled = (tree: ReleaseTree, session: string, runs = 1) =>
  pollUntil(
    `run ${String(runs)} of ${session} to end`,
    () => historyOf(tree, session),
    entries => count(entries, 'run.terminal') >= runs,
  )
const heard = async (tree: ReleaseTree, session: string, text: string) =>
  reminders(await historyOf(tree, session)).filter(said => said.includes(text)).length

it(
  'after a handoff the successor has the dispatch and the DRB follow of its work: the late report and a DRB handed to the archived origin reach it once each, and nothing reaches the origin',
  { timeout: 600_000 },
  async () => {
    const dispatched = Promise.withResolvers<void>()
    const answers = Promise.withResolvers<void>()
    const options = {
      script: agentScript(dispatched.promise, answers.promise),
      permission: 'bypass-permissions',
      model: 'moonshotai/kimi-k2.7-code',
      compactionTriggerPercent: '20',
      unacknowledgedResults: 8,
      extraHistoryKinds: ['message.system_reminder'],
    }
    await onReleaseTree(options, async tree => {
      const origin = await tree.startSession('Make a poster.')
      const { ctx, dispatching } = await registryAs(tree, origin)
      const accepted = await dispatching.dispatch(ctx, {
        mode: 'delegate',
        agent: 'coding',
        instruction: 'Pick three colours.',
        call: 'call-that-no-tool-made',
      })
      if (accepted.kind !== 'done') throw new Error(JSON.stringify(accepted))
      const { id } = accepted.value
      dispatched.resolve()

      const successor = await pollUntil(
        'the session to hand off',
        async () => {
          const listed = await tree.cli(['list-sessions', '--relation', 'handoff'])
          const { body } = JSON.parse(listed.stdout) as {
            body: { sessions: { session: string; origin: string }[] }
          }
          return body.sessions.find(item => item.origin === origin)?.session ?? ''
        },
        found => found !== '',
      )
      await settled(tree, origin)
      expect(toolResults(await settled(tree, successor)).join('\n')).toContain(id)

      const next = await registryAs(tree, successor)
      expect((await next.made()).map(each => [each.id, each.state])).toEqual([[id, 'started']])
      answers.resolve()
      expect((await next.delivered(id)).delivery).toEqual({ kind: 'delivered', to: 'input' })
      await settled(tree, successor, 2)

      expect('ok' in (await tree.archive(origin))).toBe(true)
      const services = tree.scope.get(drbKey) as DrbServices
      const { tenant, principal } = tree.registrar()
      const asker = { tenant: drbTenantOf(tenant)!, principal }
      const by = { kind: 'person', principal: 'ana' } as const
      const listed = await services.manage.list(asker, { state: 'open', text: '', limit: 10 })
      const poster = listed.kind === 'done' ? listed.value.drbs[0] : undefined
      if (poster === undefined) throw new Error(JSON.stringify(listed))
      const input = { drb: poster.id, to: origin, request: 'h1', words: TAKE_OVER }
      expect(await services.use.handoff(asker, by, input)).toEqual({ kind: 'done', value: null })
      await settled(tree, successor, 3)
      const shown = await services.manage.show(asker, poster.id)
      expect(shown).toMatchObject({
        value: {
          follows: [{ recipient: { kind: 'session', consumer: successor }, member: null }],
          handoffs: [
            {
              what: { kind: 'handoff', to: successor, input: 'h1' },
              fate: { kind: 'ended', outcome: 'completed' },
            },
          ],
        },
      })

      expect([
        await heard(tree, successor, REPORT),
        await heard(tree, successor, TAKE_OVER),
        await heard(tree, origin, REPORT),
        await heard(tree, origin, TAKE_OVER),
      ]).toEqual([1, 1, 0, 0])
      expect(count(await historyOf(tree, origin), 'run.started')).toBe(1)
      expect(misfiled(tree.storageRoot, { origin, successor })).toEqual(FILED)
    })
  },
)
