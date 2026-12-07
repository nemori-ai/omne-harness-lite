import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import {
  announcePublished,
  subscribePublished,
  type PublishedTarget,
} from '../src/cordis/published-queue.ts'

const tenant = tenantCodec.parse(
  `{"organization":"org_${'0'.repeat(26)}","account":"acc_${'0'.repeat(26)}"}`,
)
if (!tenant.ok) throw new Error('fixture: the tenant parses')
const target = (execution: string): PublishedTarget => ({
  tenant: tenant.value,
  session: 'session' as SessionId,
  execution: execution as AgentExecutionId,
})
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

function counting() {
  const ctx = new Context()
  const runs: string[] = []
  let open = Promise.withResolvers<void>()
  subscribePublished(
    ctx,
    () => false,
    async ({ execution }) => {
      runs.push(execution)
      await open.promise
    },
  )
  const announce = (execution: string) => announcePublished(ctx, () => {}, target(execution))
  const release = () => {
    open.resolve()
    open = Promise.withResolvers<void>()
  }
  return { runs, announce, release }
}

it('runs once more for any number of notices that came while a round for the same execution waited', async () => {
  const q = counting()
  q.announce('e1')
  await settle()
  expect(q.runs).toEqual(['e1'])
  for (let at = 0; at < 5; at += 1) q.announce('e1')
  await settle()
  q.release()
  await settle()
  q.release()
  await settle()
  expect(q.runs).toEqual(['e1', 'e1'])
})

it('keeps a round for each execution, and a notice after a round began gets a round of its own', async () => {
  const q = counting()
  q.announce('e1')
  await settle()
  q.announce('e2')
  q.announce('e1')
  q.announce('e2')
  await settle()
  q.release()
  await settle()
  expect(q.runs).toEqual(['e1', 'e2'])
  q.announce('e2')
  q.release()
  await settle()
  q.release()
  await settle()
  q.release()
  await settle()
  expect(q.runs).toEqual(['e1', 'e2', 'e1', 'e2'])
})
