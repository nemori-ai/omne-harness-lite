// @module-tag slow
// A daemon with its workers, as it is installed. A session that really rests, and one whose tenant another process holds:
// what a person saves then is still told to it with its next round, and once.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  place,
  roundOf,
  startLabDaemon,
  until,
  type LabDaemon,
  type Placement,
} from '../support/lab-placement.ts'
import { readHistoryPage, tenantOf } from '../support/protocol-clients.ts'

const sha = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`
const READ = {
  id: 'call_read',
  tool: 'Files',
  arguments: { command: 'read', intent: 'read it', params: { path: 'cart.ts' } },
}
let lab: LabDaemon
beforeAll(async () => {
  lab = await startLabDaemon({
    prefix: 'others-changed',
    script: {
      steps: [
        { when: { has: ['READ-CART'], lacks: ['call_read'] }, call: [READ] },
        { when: {}, say: 'done' },
      ],
    },
  })
}, 360_000)
afterAll(async () => {
  expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
}, 60_000)

type Body = Record<string, unknown>

it.each(['together', 'apart'] satisfies Placement[])(
  'a file saved while the session rests is told with its next round, once (tenant and session %s)',
  { timeout: 300_000 },
  async placement => {
    const world = await place(lab, placement, `rest-${placement}`)
    const directory = join(lab.root, `shop-${placement}`)
    mkdirSync(directory)
    writeFileSync(join(directory, 'cart.ts'), 'a\nb\nc\n')
    const body = async (args: readonly string[], slot?: number) => {
      const ran = await world.omne(args, slot)
      expect(ran.status, `${ran.stdout}${ran.stderr}`).toBe(0)
      return ran.result?.['body'] as Body
    }
    const { workspace, instance } = await body(['workspace', 'register', directory])
    const at = { workspace: String(workspace), instance: String(instance) }
    const create = ['create-session', '--definition', 'general-purpose']
    const selected = ['--workspace', at.workspace, '--instance', at.instance]
    const session = String((await body([...create, ...selected], 1))['session'])
    const holder = () => lab.holderOf(world.tenant, sessionDomainOf(world.tenant, session))
    const rests = () => until(async () => (await holder()) === undefined, 'it to rest', 120_000)

    await roundOf(world, session, 'READ-CART')
    await rests()
    const tenant = tenantOf(world.tenant)
    const { workspace: files, session: sessions } = world.clients()
    const written = await files['write-file']({
      tenant,
      ...at,
      path: 'cart.ts',
      operation: { id: `save-${placement}`, atMs: Date.now() },
      write: {
        kind: 'put',
        content: { kind: 'whole', bytes: new TextEncoder().encode('a\nB\nc\n') },
        over: sha('a\nb\nc\n'),
      },
    })
    expect(written).toMatchObject({ outcome: 'succeeded' })
    expect(await holder()).toBeUndefined()
    const asked = { tenant, session, ...at }
    expect(await sessions['read-touched-file']({ ...asked, path: 'cart.ts' })).toMatchObject({
      outcome: 'succeeded',
      body: { touched: true, working: false },
    })
    expect(await sessions['read-touched-file']({ ...asked, path: 'other.ts' })).toMatchObject({
      body: { touched: false },
    })
    await rests()

    const toldAfter = async (words: string): Promise<number> => {
      await roundOf(world, session, words)
      const page = await readHistoryPage(world.clients(), world.tenant, session)
      if (page.outcome !== 'succeeded') throw new Error(`read-history answered ${page.outcome}`)
      expect(page.body.exhausted).toBe(true)
      const reminders = page.body.entries.filter(({ kind }) => kind === 'message.system_reminder')
      return reminders.filter(entry =>
        JSON.stringify(entry).includes('were changed by others since'),
      ).length
    }
    expect(await toldAfter('Go on.')).toBe(1)
    await rests()
    expect(await toldAfter('Go on again.')).toBe(1)
  },
)
