// @module-tag slow
import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bodyOf, runOmne } from '../r9/support.ts'
import { place, startLabDaemon, type LabDaemon } from '../support/lab-placement.ts'
import { readHistoryPage, tenantOf } from '../support/protocol-clients.ts'

const SCRIPT = { steps: [{ when: { has: ['noop'] }, say: 'ok' }] }

function ledgerRows(stateRoot: string): readonly string[] {
  const db = new DatabaseSync(join(stateRoot, 'storage', 'unit-owners.sqlite'), { readOnly: true })
  try {
    return db
      .prepare('select domain, epoch, owner from lease order by domain')
      .all()
      .map(
        row => `${String(row['domain'])}@${String(row['epoch'])}=${String(row['owner'] ?? 'null')}`,
      )
  } finally {
    db.close()
  }
}

function stateFiles(stateRoot: string): readonly string[] {
  const found: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (!entry.name.endsWith('-wal') && !entry.name.endsWith('-shm'))
        found.push(relative(stateRoot, full))
    }
  }
  walk(stateRoot)
  return found.sort()
}

function tenantJobLines(lab: LabDaemon): readonly string[] {
  return `${lab.out()}\n${lab.err()}`
    .split('\n')
    .filter(line => line.includes('tenant job started:') || line.includes('tenant job stopped:'))
}

function missingTenantId() {
  const org = organizationCodec.parse('org_00000000000000000000000000')
  const acc = accountCodec.parse('acc_00000000000000000000000000')
  if (!org.ok || !acc.ok) throw new Error('failed to mint missing tenant id')
  return tenant(org.value, acc.value)
}

function missingSessionOf(existing: string): string {
  const last = existing.at(-1) === '0' ? '1' : '0'
  return `${existing.slice(0, -1)}${last}`
}

describe('K8-1 refused calls leave nothing behind', () => {
  let lab: LabDaemon | undefined
  beforeAll(async () => {
    lab = await startLabDaemon({ prefix: 'lab-refused-nothing', script: SCRIPT })
  }, 240_000)
  afterAll(async () => {
    if (lab !== undefined) expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
  }, 60_000)

  it.fails(
    'refuses calls naming another tenant, a nonexistent tenant, or a nonexistent session without adding ledger rows, state files, or tenant jobs',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const activeLab = lab!
      const alice = await place(activeLab, 'apart', 'alice')
      const bobHome = join(activeLab.root, 'bob-other')
      const bobRegistered = await runOmne({
        args: ['register', '--login-identifier', `bob-${randomBytes(3).toString('hex')}`],
        home: bobHome,
        server: activeLab.origin,
        cwd: activeLab.root,
        credential: `pw-${randomBytes(8).toString('hex')}`,
      })
      expect(bobRegistered.status, bobRegistered.stderr).toBe(0)
      const otherTenant = tenantOf(String(bodyOf(bobRegistered)['tenantId']))
      const missingTenant = missingTenantId()
      const missingSession = missingSessionOf(alice.first)

      const snapshot = () => ({
        ledger: ledgerRows(activeLab.stateRoot),
        files: stateFiles(activeLab.stateRoot),
        jobs: tenantJobLines(activeLab),
      })
      const before = snapshot()

      const clients = alice.clients()
      const otherCall = await clients.session['list-sessions']({
        tenant: otherTenant,
        cursor: null,
        limit: 10 as never,
      })
      const missingTenantCall = await clients.session['list-sessions']({
        tenant: missingTenant,
        cursor: null,
        limit: 10 as never,
      })
      const missingSessionCall = await readHistoryPage(clients, alice.tenant, missingSession)

      expect({
        other: otherCall.outcome,
        missingTenant: missingTenantCall.outcome,
        missingSession: missingSessionCall.outcome,
      }).toEqual({
        other: 'denied',
        missingTenant: 'denied',
        missingSession: 'denied',
      })

      expect(snapshot()).toEqual(before)
    },
  )
})
