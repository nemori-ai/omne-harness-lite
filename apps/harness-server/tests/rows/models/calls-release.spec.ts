// @module-tag slow
// Starts the release tree: an agent asks another model one question with Models chat, and puts typed
// questions to a decision model with Models decide; each call waits for its Model call and gives
// what that call gave, and nothing of it comes back later as a reminder.
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { savedTenant } from '../../r9/support.ts'
import { answeringDecisions, type AskedDecision } from '../../support/decisions-script.ts'
import { planner, plannedFollowing } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { answersOf, callsByCommand, listed, modelCallOf, models, usable } from './support.ts'

const PROMPT = 'models-call-prompt: name one prime number'
const ASK = {
  state: 'The build passed on the last commit.',
  questions: {
    passed: {
      type: 'choice',
      instructions: 'Did the build pass?',
      criteria: { holds: 'it passed', fails: 'it did not' },
    },
    Alive: { type: 'noul', instructions: 'Is the service alive?' },
  },
}

describe('the Models calls on the release tree (C3, C4)', () => {
  it(
    'chat gives the reply of the model asked, decide gives the answers of the decision model, and neither comes back late',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const decided: AskedDecision[] = []
      const prompts: Asked[] = []
      // The request a Models chat makes carries the prompt and offers no tool; the agent's own requests offer tools.
      const chat: typeof plannedFollowing = request => {
        const { asked } = request
        if (asked.mentions(PROMPT) && asked.tools.length === 0) prompts.push(asked)
        return plannedFollowing(request)
      }
      const script = answeringDecisions(chat, () => ({ criterion: 'holds' }), decided)
      const options = {
        script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const ask = planner(tree)
        const found = await ask(session, [models('search', { kind: 'llm' })])
        const llm = usable(found)
        const efforts = listed(found).find(line => line['model'] === llm)?.['reasoningEfforts']
        expect(efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
        const decisions = usable(await ask(session, [models('search', { kind: 'decisions' })]))

        const said = await ask(
          session,
          [models('chat', { model: llm, prompt: PROMPT, system: 'Answer in one word.' })],
          [models('decide', { model: decisions, ask: ASK })],
        )
        const went = expect.stringMatching(
          /^It went as a normal request and took [\d a-z]+; cost: /u,
        )
        expect(answersOf(said, 'chat'), said).toEqual([{ model: llm, reply: 'done', went }])
        expect(prompts).toHaveLength(1)
        expect(prompts[0]?.model).toBe(llm)
        expect(prompts[0]?.transcript).toContain('Answer in one word.')

        // The effort of the call is the effort of the request; one the model lacks sends nothing.
        await ask(session, [models('chat', { model: llm, prompt: PROMPT, reasoningEffort: 'low' })])
        await ask(session, [models('chat', { model: llm, prompt: PROMPT, reasoningEffort: 'max' })])
        const effortsOf = (line: Record<string, unknown>) => line['reasoningEfforts'] as string[]
        const less = listed(found).find(line => line['usable'] && !effortsOf(line).includes('max'))
        if (less === undefined) throw new Error('every usable model has the highest effort')
        const refused = await ask(session, [
          models('chat', { model: less['model'], prompt: PROMPT, reasoningEffort: 'max' }),
        ])
        expect(refused).toContain(
          `reasoningEffort: ${String(less['model'])} takes one of ${effortsOf(less).join(', ')}; you gave max.`,
        )
        expect(prompts.map(each => each.effort).slice(1)).toEqual(['low', 'max'])

        expect(answersOf(said, 'decide')).toEqual([
          {
            model: decisions,
            answers: {
              passed: { type: 'choice', choice: 'holds', probabilities: { holds: 0.97 } },
              Alive: { type: 'noul', noul: 0.97 },
            },
            went,
          },
        ])
        expect(decided.map(item => item.questions)).toEqual([ASK.questions])

        // The call took each result before Model pushed it again: the push is saved, Model acknowledges
        // and cleans up, and nothing reaches the session as a late reminder.
        const tenant = tenantOf(savedTenant(tree.home))
        const calls = await callsByCommand(tree, tenant, session)
        expect(Object.keys(calls).sort()).toEqual(['chat', 'decide'])
        for (const purpose of ['chat', 'decide'] as const)
          await pollUntil(
            `the ${purpose} Model call to be acknowledged and cleaned up`,
            async () =>
              (await modelCallOf(tree, tenant, session, calls[purpose] ?? '', purpose)).custody,
            custody => custody.kind === 'acknowledged' && custody.cleanup === 'released',
          )
        const late = (await historyOf(tree, session)).filter(entry =>
          JSON.stringify(entry).includes('ended after the call stopped waiting'),
        )
        expect(late).toEqual([])

        // C9: the model sends of the session hold the calls Models made beside the agent's own. In
        // this tree only this session sends, so they are every model send of the tenant.
        const records = async (...scope: string[]) => {
          const span = [
            '--since',
            new Date(Date.now() - 3_600_000).toISOString(),
            '--before',
            new Date(Date.now() + 3_600_000).toISOString(),
          ]
          type Entry = { source: string; consumer: { purpose: string } }
          type Page = { body: { entries: Entry[]; next: string | null } }
          const purposes: string[] = []
          for (
            let after: string | null = null, pages = 0;
            pages === 0 || after !== null;
            pages += 1
          ) {
            const more = after === null ? [] : ['--after', after]
            const read = await tree.cli(['list-usage-records', ...span, ...scope, ...more])
            const page = (JSON.parse(read.stdout) as Page).body
            for (const entry of page.entries)
              if (entry.source === 'model') purposes.push(entry.consumer.purpose)
            after = page.next
          }
          return purposes.sort()
        }
        const ofTenant = await records()
        expect(ofTenant).toEqual(expect.arrayContaining(['chat', 'decide', 'main']))
        expect(await records('--session', session)).toEqual(ofTenant)
      })
      expect(exitCode).toBe(0)
    },
  )
})
