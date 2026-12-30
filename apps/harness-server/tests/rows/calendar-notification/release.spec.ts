// @module-tag slow
import { readdirSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runtimeContextTenantScopeKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import { tenantScopeIssuerOf } from '../../../src/entry/principals.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'

type Reply = Readonly<{ status: number; json: any }>

function call(tree: ReleaseTree, path: string, body: unknown) {
  const text = JSON.stringify(body)
  return new Promise<Reply>((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: tree.port,
        method: 'POST',
        path,
        headers: {
          host: `127.0.0.1:${tree.port}`,
          authorization: `Bearer ${savedLoginProof(tree.home)}`,
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(text)),
          'omne-message-id': `m-${Math.random()}`,
        },
      },
      res => {
        let reply = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          reply += chunk
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(reply) }))
      },
    )
    req.on('error', reject)
    req.end(text)
  })
}

/** Reads Notification's need through the tenant-level scope: the standing items open now. */
async function standingItems(tree: ReleaseTree): Promise<any> {
  const { tenant } = tree.registrar()
  const principal = tenantScopeIssuerOf(tree.env)(tenant)
  const scope = tree.scope.get(runtimeContextTenantScopeKey)
  if (principal === undefined || scope === undefined) return { failure: 'no reader' }
  return scope.read(principal, tenant, {
    consumer: 'coordinator',
    blocks: [],
    needs: ['notification.standing-items'],
  })
}

async function calendarItems(tree: ReleaseTree): Promise<readonly any[]> {
  const read = await standingItems(tree)
  if ('failure' in read) return []
  return read.ok.entries
    .filter((entry: any) => entry.kind === 'value')
    .flatMap((entry: any) => entry.value)
    .filter((item: any) => item.source === 'calendar.supply')
}

/** Rows of the store of the tenant; none while it is not there. */
function tenantRows(tree: ReleaseTree, query: string): readonly any[] {
  const domains = join(tree.storageRoot, 'domains')
  const prefix = Buffer.from('tenant/').toString('hex')
  const file = readdirSync(domains).find(
    name => name.startsWith(prefix) && name.endsWith('.sqlite'),
  )
  if (file === undefined) return []
  const db = new DatabaseSync(join(domains, file), { readOnly: true, timeout: 5000 })
  try {
    return db.prepare(query).all()
  } finally {
    db.close()
  }
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const end = Date.now() + 60_000
  for (;;) {
    const value = await read()
    if (done(value) || Date.now() > end) return value
    await new Promise(resolve => setTimeout(resolve, 250))
  }
}

describe('the calendar-notification row', () => {
  it(
    'makes the calendar a notification source whose open supply risks Notification reads as standing items',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        await tree.startSession('hello')
        const tenant = savedTenant(tree.home)
        const sources = await call(tree, '/api/notification/v2/list-sources', { tenant })
        const calendar = sources.json.body.sources.find(
          (source: any) => source.name === 'calendar.supply',
        )
        expect(calendar?.types.map((type: any) => [type.name, type.kind])).toEqual([
          ['coverage-warning', 'standing'],
          ['coverage-critical', 'standing'],
          ['supply-failing', 'standing'],
        ])
        // The sources point at a closed loopback port in tests, so every calendar's supply fails.
        const items = await until(
          () => calendarItems(tree),
          found => found.length === 3,
        )
        expect(items.map(item => item.id).sort()).toEqual([
          'calendar.supply/cn-legal-holidays/supply-failing',
          'calendar.supply/jp-legal-holidays/supply-failing',
          'calendar.supply/us-federal-holidays/supply-failing',
        ])
        const again = await calendarItems(tree)
        expect(again.map(item => item.id).sort()).toEqual(items.map(item => item.id).sort())
        const dates = await call(tree, '/api/calendar/v1/list-calendars', { tenant })
        expect(dates.json).toMatchObject({ outcome: 'succeeded' })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'reminds a person who set supply failures to strong once for each open risk, and keeps the items out of the inbox',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        await tree.startSession('hello')
        const tenant = savedTenant(tree.home)
        const person = { kind: 'person' }
        await until(
          () => calendarItems(tree),
          found => found.length === 3,
        )
        const set = await call(tree, '/api/notification/v2/set-subscription', {
          tenant,
          recipient: person,
          source: 'calendar.supply',
          type: 'supply-failing',
          scope: { kind: 'all' },
          level: 'strong',
          note: null,
          term: { kind: 'standing' },
        })
        expect(set.json).toMatchObject({ outcome: 'succeeded', body: { level: 'strong' } })
        // A standing item never enters the inbox; the reminder is a delivery Notification records once.
        const reminders = () =>
          tenantRows(
            tree,
            "select r.item as item, u.pending as pending from nt_reminders r join nt_units u on u.id = json_array(r.recipient, 'default', 'standing', r.item) where r.recipient = 'person' order by r.item",
          )
        const end = Date.now() + 150_000
        let reminded = reminders()
        while (reminded.length < 3 && Date.now() < end) {
          await new Promise(resolve => setTimeout(resolve, 1000))
          reminded = reminders()
        }
        expect(reminded).toEqual([
          { item: 'calendar.supply/cn-legal-holidays/supply-failing', pending: 0 },
          { item: 'calendar.supply/jp-legal-holidays/supply-failing', pending: 0 },
          { item: 'calendar.supply/us-federal-holidays/supply-failing', pending: 0 },
        ])
        const inbox = await call(tree, '/api/notification/v2/list-inbox', {
          tenant,
          recipient: person,
          filter: 'all',
          after: null,
          limit: 50,
        })
        expect(
          inbox.json.body.entries.filter((entry: any) => entry.source === 'calendar.supply'),
        ).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'counts a supply failure that began before the beat in the digest of that beat, at the default level',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const time = simulatedTime({ wall: Date.parse('2026-11-20T01:05:00.000Z') })
      time.run({ speed: 1 })
      const clock = { source: time.source, protocol: 'simulated-clock' as const }
      const options = { script: toolCallsThenText(() => []), time: clock }
      const exitCode = await onReleaseTree(options, async tree => {
        await tree.startSession('hello')
        const failures = async () =>
          (await calendarItems(tree)).filter(item => item.type === 'supply-failing')
        const open = await until(failures, found => found.length === 3)
        expect(open).toHaveLength(3)
        // The beat of a person is an hour, on the hour.
        time.setWall(Date.parse('2026-11-20T02:00:00.500Z'))
        expect(await failures()).toEqual(open)
        const digests = async () =>
          tenantRows(tree, 'select record from nt_units')
            .map(row => JSON.parse(row.record).body)
            .filter(body => body.kind === 'digest')
        const [digest] = await until(digests, found => found.length > 0)
        expect(digest).toMatchObject({ standingOpen: (await calendarItems(tree)).length })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'leaves the calendar working and Notification without calendar items when the row is left out',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const exitCode = await onReleaseTree(
        { script: toolCallsThenText(() => []), withoutRows: ['calendar-notification'] },
        async tree => {
          await tree.startSession('hello')
          const tenant = savedTenant(tree.home)
          const sources = await call(tree, '/api/notification/v2/list-sources', { tenant })
          expect(sources.json.body.sources.map((source: any) => source.name)).not.toContain(
            'calendar.supply',
          )
          expect(await calendarItems(tree)).toEqual([])
          const dates = await call(tree, '/api/calendar/v1/answer', {
            tenant,
            question: { kind: 'day', date: '2026-10-01' },
          })
          expect(dates.json).toMatchObject({ outcome: 'succeeded' })
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
