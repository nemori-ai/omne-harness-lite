// @module-tag slow
// Starts the release tree: one Code program asks three models the same question and a decision
// model one question, all at once, and picks one answer by what it says (C8).
import type { TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { answeringDecisions, type AskedDecision } from '../../support/decisions-script.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const QUESTION = 'c8-question: name one prime number'
const ASK = {
  state: 'Seven is prime.',
  questions: { holds: { type: 'noul', instructions: 'Is the statement true?' } },
}

const sse = (events: readonly unknown[]) =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

/** A chat model's reply: its own name, and the longest one from the model the test favours. */
function replyOf(model: string, favoured: string) {
  const provider = model.startsWith('anthropic/') ? 'Anthropic' : 'OpenAI'
  const text =
    model === favoured ? `${model} says seven, and seven is prime` : `${model} says seven`
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: sse([
      { model, provider, choices: [{ delta: { content: text } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ]),
  }
}

/** The routes a person can use now, of one kind. */
async function routes(tree: ReleaseTree, tenant: TenantId, kind: 'llm' | 'decisions') {
  const listed = await tree.clients.model['list-models']({ tenant, kind })
  if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
  return (listed.body.models as readonly { route: string; selectable: boolean }[])
    .filter(item => item.selectable)
    .map(item => item.route)
}

describe('Models from a program, on the release tree (C8)', () => {
  it(
    'a program asks three models and a decision model at once, gets four values, and picks one answer by its value',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const program = { code: '' }
      const chats: string[] = []
      const asked: AskedDecision[] = []
      let favoured = ''
      const agent = toolCallsByRequest(body => {
        const last = (
          JSON.parse(body) as { messages?: { role: string; content: unknown }[] }
        ).messages?.at(-1)
        if (last?.role !== 'user' || !JSON.stringify(last.content).includes('start: c8')) return []
        const call = { command: 'execute', intent: 'test call', code: program.code }
        return [{ id: 'call_c8', tool: 'Code', arguments: JSON.stringify(call) }]
      })
      const models: GatewayScript = request => {
        const body = JSON.parse(request.body) as { model: string; tools?: unknown[] }
        if (!request.body.includes(QUESTION) || (body.tools ?? []).length > 0) return agent(request)
        chats.push(body.model)
        return replyOf(body.model, favoured)
      }
      const script = answeringDecisions(models, () => ({ criterion: 'holds' }), asked)
      const exitCode = await onReleaseTree(
        // Four Models calls of one program hold a share of the tenant each at once.
        { script, permission: 'bypass-permissions', unacknowledgedResults: 8 },
        async tree => {
          const tenant = tenantOf(savedTenant(tree.home))
          const llms = (await routes(tree, tenant, 'llm')).slice(0, 3)
          const [decider] = await routes(tree, tenant, 'decisions')
          expect(llms).toHaveLength(3)
          favoured = llms[1] ?? ''
          program.code = [
            `const models = ${JSON.stringify(llms)}`,
            'const [a, b, c, verdict] = await Promise.all([',
            `  ...models.map(model => Models.chat({ model, prompt: ${JSON.stringify(QUESTION)} })),`,
            `  Models.decide({ model: ${JSON.stringify(decider)}, ask: ${JSON.stringify(ASK)} }),`,
            '])',
            'const picked = [a, b, c].reduce((best, one) => (one.reply.length > best.reply.length ? one : best))',
            'return { picked: picked.model, replies: [a, b, c].map(one => one.model), verdict: verdict.answers }',
          ].join('\n')

          const session = await tree.startSession('start: c8')
          const entries = await pollUntil(
            'the run of the program to end',
            () => historyOf(tree, session),
            seen => seen.some(entry => entry.kind === 'run.terminal'),
          )
          const result = toolResults(entries).find(text => text.includes('Code execute')) ?? ''
          expect(result, result).toContain('done Code execute')
          const value = JSON.parse(
            /\nresult:\n(.*)\ncalls:/su.exec(result)?.[1] ?? 'null',
          ) as unknown
          expect(value).toEqual({
            picked: favoured,
            replies: llms,
            verdict: { holds: { type: 'noul', noul: 0.01 } },
          })
          expect([...chats].sort()).toEqual([...llms].sort())
          expect(asked.map(item => item.questions)).toEqual([ASK.questions])
          expect(result).toMatch(/calls: 4 completed/u)
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
