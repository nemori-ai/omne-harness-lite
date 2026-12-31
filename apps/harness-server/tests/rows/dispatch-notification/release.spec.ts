// @module-tag slow
import type { CallContext, Dispatch, DispatchId, SessionRef } from '@omne-harness/dispatch-contract'
import { tenantIdSchema } from '@omne-harness/dispatch-contract'
import { dispatchingKey } from '@omne-harness/dispatch-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema as notificationTenant } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const PERSON = { kind: 'person' } as const
/** What the owner's inbox holds from dispatch.reports, by type. */
async function inbox(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  const asOwner = {
    tenant: notificationTenant.parse(tenant.value),
    subject: null,
    actor: { kind: 'owner' },
  } as const
  const inboxOf = tree.scope.get(notificationInboxKey)
  const page = await inboxOf?.list(asOwner, {
    recipient: PERSON,
    filter: 'all',
    after: null,
    limit: 50,
  })
  if (page?.kind !== 'done') return []
  const seen = []
  for (const entry of page.value.entries) {
    if (entry.source !== 'dispatch.reports') continue
    const read = await inboxOf?.read(asOwner, { recipient: PERSON, identity: entry.identity })
    const view = read?.kind === 'done' ? read.value : null
    seen.push({
      type: entry.type,
      title: entry.title,
      level: entry.level,
      cause: entry.cause,
      subject: view?.subject ?? null,
      place: view?.place ?? null,
      body: view?.body ?? null,
      locator: view?.locator ?? null,
    })
  }
  return seen.sort((left, right) => left.type.localeCompare(right.type))
}

describe('dispatch as a source of notification, on the release tree', () => {
  it(
    'tells the owner once that a dispatch delivered, and the report still reaches the dispatcher',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      await onReleaseTree(
        { script: toolCallsThenText(() => []), permission: 'bypass-permissions' },
        async tree => {
          const { tenant } = tree.registrar()
          const parent = await tree.startSession('Say hello.')
          await pollUntil(
            'the first run of the parent',
            () => historyOf(tree, parent),
            entries => entries.some(entry => entry.kind === 'run.terminal'),
          )
          const text = tenantCodec.encode(tenant)
          if (!text.ok) throw new Error('the tenant has no text')
          const issued = await toolRuntimeHolder(tree.scope)
            .workPrincipals()
            ?.forSession({ actor: 'coordinator', tenant, session: parent as never })
          if (issued === undefined || !('ok' in issued)) throw new Error(JSON.stringify(issued))
          const dispatching = tree.scope.get(dispatchingKey)
          if (dispatching === undefined) throw new Error('no dispatching service')
          const ctx: CallContext = {
            tenant: tenantIdSchema.parse(text.value),
            subject: issued.ok,
            session: parent as unknown as SessionRef,
            asking: null,
          }
          const ask = async (call: string, instruction: string): Promise<Dispatch> => {
            const request = { mode: 'delegate', agent: 'coding', instruction, call } as const
            const accepted = await dispatching.dispatch(ctx, request)
            if (accepted.kind !== 'done') throw new Error(JSON.stringify(accepted))
            return accepted.value
          }
          const settled = (id: DispatchId) =>
            pollUntil(
              'the dispatch settled',
              () => dispatching.show(ctx, id),
              answer =>
                answer.kind === 'done' &&
                answer.value.notice !== 'pending' &&
                answer.value.delivery?.kind !== 'pending' &&
                answer.value.delivery !== null,
            )
          const good = await ask('call-good', 'Summarize: the sky is blue.')
          const shownGood = await settled(good.id)
          expect(shownGood).toMatchObject({
            kind: 'done',
            value: {
              state: 'reported',
              notice: 'taken',
              delivery: { kind: 'delivered', to: 'input' },
            } satisfies Partial<Dispatch>,
          })
          const seen = await pollUntil(
            'the event in the inbox',
            () => inbox(tree),
            entries => entries.length >= 1,
          )
          expect(seen).toEqual([
            {
              type: 'delivered',
              title: 'coding 交付了',
              level: 'weak',
              cause: { kind: 'type-default' },
              subject: 'coding',
              place: parent,
              body: 'done',
              locator: { kind: 'session', ref: good.session },
            },
          ])
          const child = good.session as unknown as SessionRef
          const asChild = await toolRuntimeHolder(tree.scope)
            .workPrincipals()
            ?.forSession({ actor: 'coordinator', tenant, session: child as never })
          if (asChild === undefined || !('ok' in asChild)) throw new Error(JSON.stringify(asChild))
          const deeper = await dispatching.dispatch(
            { ...ctx, subject: asChild.ok, session: child },
            { mode: 'delegate', agent: 'coding', instruction: 'Again.', call: 'call-deep' },
          )
          expect(deeper.kind).toBe('done')
          const both = await pollUntil(
            'the event of the deeper one',
            () => inbox(tree),
            entries => entries.length >= 2,
          )
          expect(both.map(entry => entry.place)).toEqual([parent, parent])
        },
      )
    },
  )
})
