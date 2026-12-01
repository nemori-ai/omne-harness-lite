// @module-tag slow
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import type { KindName } from '@omne-harness/canvas-contract'
import { canvasKey, putKind } from '@omne-harness/canvas-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import {
  notificationInboxKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { defineRow } from '../../../src/row.ts'
import { canvasNotificationRow } from '../../../src/rows/canvas-notification/index.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import {
  onReleaseTreeRuns,
  pollUntil,
  toolCallsThenText,
  type AddedRow,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const PERSON = { kind: 'person' } as const

const PROBE_KIND: AddedRow = {
  id: 'canvas-probe-kinds',
  plugin: 'canvasProbeKindsRow',
  config: {},
  definition: defineRow({
    row: 'canvas-probe-kinds',
    implementation: 'real',
    manifest: { provides: [], injects: [dynamisKey, canvasKey], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      name: 'canvas-probe-kinds',
      inject: [dynamisKey, canvasKey],
      apply(ctx: Context) {
        putKind(ctx, {
          name: 'probe.note' as KindName,
          label: 'note',
          summary: 'a note, declared by a test',
          reference: 'any text',
        })
      },
    },
  }),
}

const CANVAS_NOTIFICATION: AddedRow = {
  id: 'canvas-notification',
  plugin: 'canvasNotificationRow',
  config: {},
  definition: canvasNotificationRow,
}

/** One call of canvas/v1 as the owner; its outcome must be succeeded. */
async function call(tree: ReleaseTree, operation: string, body: Record<string, unknown>) {
  const response = await fetch(`http://127.0.0.1:${String(tree.port)}/api/canvas/v1/${operation}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(tree.home)}`,
      'omne-message-id': 'm-canvas',
    },
    body: JSON.stringify({ tenant: savedTenant(tree.home), canvas: 'main', ...body }),
  })
  const text = await response.text()
  expect(JSON.parse(text).outcome, text).toBe('succeeded')
}

function owner(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  return {
    tenant: tenantIdSchema.parse(tenant.value),
    subject: null,
    actor: { kind: 'owner' },
  } as const
}

/** What the owner's inbox holds from canvas.piles, oldest first. */
async function inbox(tree: ReleaseTree) {
  const asOwner = owner(tree)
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
    if (entry.source !== 'canvas.piles') continue
    const read = await inboxOf?.read(asOwner, { recipient: PERSON, identity: entry.identity })
    const view = read?.kind === 'done' ? read.value : null
    seen.push({
      type: entry.type,
      title: entry.title,
      subject: view?.subject ?? null,
      body: view?.body ?? null,
      locator: view?.locator ?? null,
    })
  }
  return seen
}

/** The pile events the canvas still owes to the outside, in every tenant's database. */
function owed(tree: ReleaseTree): number {
  const domains = join(tree.storageRoot, 'domains')
  let count = 0
  for (const file of readdirSync(domains).filter(name => name.endsWith('.sqlite'))) {
    const db = new DatabaseSync(join(domains, file), { readOnly: true })
    try {
      const has = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'canvas_pile_events'").get()
      if (has !== undefined)
        count += Number(
          (db.prepare('SELECT count(*) AS n FROM canvas_pile_events').get() as { n: number }).n,
        )
    } finally {
      db.close()
    }
  }
  return count
}

async function walk(tree: ReleaseTree) {
  await call(tree, 'place', { reference: { kind: 'probe.note', ref: 'n1' }, at: { x: 0, y: 0 } })
  await call(tree, 'place', { reference: { kind: 'probe.note', ref: 'n2' }, at: { x: 400, y: 0 } })
  await call(tree, 'pile', { pile: 'p1', items: ['i1'] })
  await call(tree, 'pile', { pile: 'p1', items: ['i2'] })
  await call(tree, 'arrange', { piles: [{ pile: 'p1', name: '下周' }] })
  await call(tree, 'scatter', { pile: 'p1' })
}

const options = {
  script: toolCallsThenText(() => []),
  addedRows: [PROBE_KIND, CANVAS_NOTIFICATION],
}
const changed = (title: string, body: string) => ({
  type: 'changed',
  title,
  subject: 'p1',
  body,
  locator: { kind: 'canvas-pile', ref: 'p1' },
})

describe('the canvas as a source of notification, on the release tree', () => {
  it(
    'tells a subscribed owner each change of a pile, in order, and owes nothing after',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCodes = await onReleaseTreeRuns(options, [
        async tree => {
          const subscribed = await tree.scope.get(notificationSubscriptionsKey)?.set(owner(tree), {
            recipient: PERSON,
            source: 'canvas.piles',
            type: 'changed',
            scope: { kind: 'subject', equals: 'p1' },
            level: 'weak',
            note: null,
            term: { kind: 'standing' },
          } as never)
          expect(subscribed?.kind, JSON.stringify(subscribed)).toBe('done')
          await walk(tree)
          const seen = await pollUntil(
            'four changes of the pile',
            () => inbox(tree),
            all => Array.isArray(all) && all.length >= 4,
          )
          expect(seen).toEqual([
            changed('一叠 变了', '人 叠起来了'),
            changed('一叠 变了', '人 摆进了东西'),
            changed('下周 变了', '人 改了名字'),
            changed('下周 变了', '人 散开了'),
          ])
          await pollUntil(
            'nothing owed',
            async () => owed(tree),
            n => n === 0,
          )
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )

  it(
    'tells nobody who did not subscribe, and still settles what it kept',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCodes = await onReleaseTreeRuns(options, [
        async tree => {
          await walk(tree)
          await pollUntil(
            'nothing owed',
            async () => owed(tree),
            n => n === 0,
          )
          expect(await inbox(tree)).toEqual([])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )
})
