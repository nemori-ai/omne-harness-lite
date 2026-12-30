// @module-tag slow
// Starts the release tree: the ways a Models question can go to the background, each in a session of its own. What the
// agent reads says why the call left the foreground and which way its question goes; the question is asked once; its
// answer comes back. The agent sees and stops such a call with BkgToolCalls. The wait of Shell follows the tenant too.
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import { cliOk, command, planner, plannedFollowing } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallReferences,
  toolCallsByRequest,
} from '../../support/release-tree.ts'
import { broughtBack, models, sessionOn, setItem, usable } from './support.ts'

const STILL =
  'It is the same call, still running; nothing was sent again, and this message is not its result.'
const NEXT =
  'Its outcome will arrive as a system reminder that names this background call, and wakes you if your turn has ended. Go on with other work, or end your turn when there is none: you need not check on it. Do not make the same call again.'
const goes = (name: string, model: string) => `Models ${name} asks ${model} with a normal request.`

/** The questions that hold until the test lets each go, by its words. */
function holding() {
  const asked: Asked[] = []
  const gates = new Map<string, PromiseWithResolvers<void>>()
  const gateOf = (words: string) => {
    const gate = gates.get(words) ?? Promise.withResolvers<void>()
    gates.set(words, gate)
    return gate
  }
  const script: GatewayScript = async request => {
    // The question itself, and no other request that quotes it, such as the one for the title of the session.
    const words = /^held-\w+$/u.exec(request.asked.last?.text ?? '')?.[0]
    if (words === undefined || request.asked.tools.length > 0) return plannedFollowing(request)
    asked.push(request.asked)
    await gateOf(words).promise
    return toolCallsByRequest(() => [])(request)
  }
  return {
    script,
    release: (words: string) => gateOf(words).resolve(),
    times: (words: string) => asked.filter(each => each.mentions(words)).length,
  }
}

describe('a Models question in the background, on the release tree (C5, C6, C7)', () => {
  it(
    'goes there as the agent asks, as a person does, for a new message and by the wait the tenant set, and comes back once',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const { script, release, times } = holding()
      const options = {
        script: answeringDecisions(script, () => ({ criterion: 'holds' })),
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        // A call in the background keeps its place while the next ones of the run go on.
        unacknowledgedResults: 8,
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        const ask = planner(tree)
        const first = await sessionOn(tree)
        const model = usable(await ask(first, [models('search', { kind: 'llm' })]))
        const judge = usable(await ask(first, [models('search', { kind: 'decisions' })]))
        const arrived = (words: string) =>
          pollUntil(
            `${words} to reach the model`,
            async () => times(words),
            count => count === 1,
          )

        // The agent starts it there, sees which way it goes, and stops it.
        const seen = await ask(
          first,
          [models('chat', { model, prompt: 'held-launch', run_in_background: true })],
          [command('BkgToolCalls', 'list', {})],
          [command('BkgToolCalls', 'output', { id: 'b1' })],
          [command('BkgToolCalls', 'terminate', { id: 'b1', reason: 'not needed' })],
        )
        expect(seen).toContain(
          `This call started in the background, as you asked with run_in_background. It is still running, and this message is not its result.\n${goes('chat', model)}\n${NEXT}`,
        )
        expect(seen).toMatch(/b1 {2}running {2}ask another model {2}Models chat/u)
        expect(seen).toContain(`\n    ${goes('chat', model)}`)
        expect(seen).toContain('No output body')
        expect(seen).toContain('stop requested')
        expect(await broughtBack(tree, first, 'it was stopped before it finished')).toContain(
          'background call b1',
        )
        release('held-launch')
        expect(times('held-launch')).toBeLessThanOrEqual(1)

        const decided = await sessionOn(tree)
        const questions = { go: { type: 'noul', instructions: 'Is it ready?' } }
        const asking = {
          model: judge,
          ask: { state: 'It is.', questions },
          run_in_background: true,
        }
        expect(await ask(decided, [models('decide', asking)])).toContain(goes('decide', judge))
        await broughtBack(tree, decided, 'done Models decide')

        // A person moves it.
        const second = await sessionOn(tree)
        const pressed = ask(second, [models('chat', { model, prompt: 'held-pressed' })])
        await arrived('held-pressed')
        const call = toolCallReferences(tree.storageRoot, 'Models').at(-1) ?? ''
        await cliOk(tree, ['calls', 'background', '--session', second, '--call', call])
        expect(await pressed).toContain(
          `This call moved to the background: the user moved it there. ${STILL}\n${goes('chat', model)}\n${NEXT}`,
        )
        release('held-pressed')
        await broughtBack(tree, second, 'done Models chat')

        // A new message comes in: the question goes on, it is not taken back.
        const third = await sessionOn(tree)
        const overtaken = ask(third, [models('chat', { model, prompt: 'held-overtaken' })])
        await arrived('held-overtaken')
        await cliOk(tree, ['interrupt-input', '--session', third, '--text', 'one more thing'])
        expect(await overtaken).toContain(
          `This call moved to the background: a new message came in before it ended. ${STILL}\n${goes('chat', model)}\n${NEXT}`,
        )
        release('held-overtaken')
        await broughtBack(tree, third, 'done Models chat')
        for (const words of ['held-pressed', 'held-overtaken']) expect(times(words)).toBe(1)

        // The wait the tenant set for Shell holds for its next call.
        await setItem(tree, tenant, 'Shell', 'backgroundAfterMs', 1000)
        const fourth = await sessionOn(tree)
        const slept = await ask(fourth, [
          command('Shell', 'execute', { script: 'sleep 8; echo woke' }, 'wait a little'),
        ])
        expect(slept).toContain(
          `This call moved to the background: it had waited 1 second in the foreground, the limit set for Shell. ${STILL}\n${NEXT}`,
        )
        await broughtBack(tree, fourth, 'woke')
      })
      expect(exitCode).toBe(0)
    },
  )
})
