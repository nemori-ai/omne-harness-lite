// @module-tag slow
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import { goalReconcilingKey } from '@omne-harness/goal-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { goalNotificationRow } from '../../../src/rows/goal-notification/index.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  type AddedRow,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { DRAFT } from '../goal/journey.ts'
import { treeOf } from '../media-intake/support.ts'

const PERSON = { kind: 'person' } as const
const ROW: AddedRow = {
  id: 'goal-notification',
  plugin: 'goalNotification',
  config: {},
  definition: goalNotificationRow,
}

/** The owing column of every kept goal: the debt is cleared once the closure was taken. */
function owing(storageRoot: string): unknown[] {
  const domains = join(storageRoot, 'domains')
  for (const file of readdirSync(domains).filter(name => name.endsWith('.sqlite'))) {
    const db = new DatabaseSync(join(domains, file), { readOnly: true })
    try {
      const has = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'gl_goals'").get()
      if (has !== undefined)
        return db
          .prepare('SELECT owing FROM gl_goals')
          .all()
          .map(row => row['owing'])
    } finally {
      db.close()
    }
  }
  return []
}

/** What the owner's inbox holds from goal.closures, oldest first. */
async function inbox(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  const asOwner = {
    tenant: tenantIdSchema.parse(tenant.value),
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
  if (page?.kind !== 'done') return page?.kind ?? 'absent'
  const seen = []
  for (const entry of page.value.entries) {
    if (entry.source !== 'goal.closures') continue
    const read = await inboxOf?.read(asOwner, { recipient: PERSON, identity: entry.identity })
    const view = read?.kind === 'done' ? read.value : null
    seen.push({
      source: entry.source,
      type: entry.type,
      title: entry.title,
      level: entry.level,
      cause: entry.cause,
      subject: view?.subject ?? null,
      body: view?.body ?? null,
      locator: view?.locator ?? null,
    })
  }
  return seen
}

describe('goals as a source of notification, on the release tree', () => {
  it(
    'a goal the person cancels is in the owner inbox once, and stays once after another reconcile',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree(
        { script: toolCallsThenText(() => []), addedRows: [ROW], permission: 'bypass-permissions' },
        async tree => {
          const { goal } = tree.clients
          const text = savedTenant(tree.home)
          const session = await settledSession(tree, 'hello')
          const where = { tenant: tenantOf(text), session: sessionRef(session) }
          const set = await goal['write-goal']({
            ...where,
            operation: 'op-set-1',
            proposal: { kind: 'set', draft: treeOf(DRAFT) },
            words: null,
          } as never)
          expect(set).toMatchObject({ outcome: 'succeeded' })
          const cancelled = await goal['command-goal']({
            ...where,
            generation: 1,
            command: { kind: 'cancel' },
          } as never)
          expect(cancelled).toMatchObject({ outcome: 'succeeded' })
          const expected = [
            {
              source: 'goal.closures',
              type: 'closed',
              title: '目标取消了',
              level: 'weak',
              cause: { kind: 'type-default' },
              subject: session,
              body: DRAFT.purpose,
              locator: { kind: 'session', ref: session },
            },
          ]
          await pollUntil(
            'the closure is in the inbox',
            () => inbox(tree),
            seen => Array.isArray(seen) && seen.length > 0,
          )
          expect(await inbox(tree)).toEqual(expected)
          const tenant = tenantCodec.encode(tree.registrar().tenant)
          if (!tenant.ok) throw new Error('fixture: the tenant')
          await tree.scope.get(goalReconcilingKey)?.reconcile(tenant.value)
          expect(await inbox(tree)).toEqual(expected)
          expect(owing(tree.storageRoot)).toEqual([0])
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
