// What the release-tree tests of DRB's notifications share: sessions that make the DRB tool calls a test plans, and what a session holds from a source.
import { expect } from 'vitest'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { historyOf, pollUntil, toolResults, type ReleaseTree } from '../../support/release-tree.ts'
import { plan, type PlannedCall } from '../../support/planned-model.ts'

export type Reply = { outcome: string; body: Record<string, unknown> }

export async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Reply> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as Reply
}

export const runsOf = (entries: readonly { kind: string }[]) =>
  entries.filter(entry => entry.kind === 'run.terminal').length

/** One step of a session: one input whose run ends; it answers the tool results of that run alone. */
export const stepOf =
  (tree: ReleaseTree, session: string) =>
  async (...calls: readonly PlannedCall[]) => {
    const before = await historyOf(tree, session)
    await ok(tree, ['send-input', '--session', session, '--text', plan(calls)])
    const entries = await pollUntil(
      `${String(runsOf(before) + 1)} runs of ${session} end`,
      () => historyOf(tree, session),
      seen => runsOf(seen) > runsOf(before),
    )
    return toolResults(entries).slice(toolResults(before).length).join('\n')
  }

/** A session of the general-purpose definition and its steps. */
export async function sessionOf(tree: ReleaseTree) {
  const created = await ok(tree, [
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    'anthropic/claude-sonnet-5.6',
  ])
  const session = String(created.body['session'])
  return { session, step: stepOf(tree, session) }
}

export const askerOf = (tree: ReleaseTree) => {
  const { tenant, principal } = tree.registrar()
  return { tenant: drbTenantOf(tenant)!, principal }
}

/** What a session's agent holds from DRB, oldest first: the identity, the type and the title. */
export async function heard(
  tree: ReleaseTree,
  session: string,
  sources: readonly string[] = ['drb.drbs'],
) {
  const recipient = { kind: 'agent', ref: session } as const
  const ctx = {
    tenant: tenantIdSchema.parse(askerOf(tree).tenant),
    subject: null,
    actor: { kind: 'agent', recipient },
  } as const
  const page = await tree.scope
    .get(notificationInboxKey)
    ?.list(ctx, { recipient, filter: 'all', after: null, limit: 50 })
  if (page?.kind !== 'done') return page?.kind ?? 'absent'
  return page.value.entries
    .filter(entry => sources.includes(entry.source))
    .map(entry => [entry.identity.eventId, entry.type, entry.title])
}
