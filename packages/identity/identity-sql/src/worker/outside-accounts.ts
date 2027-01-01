import { codeBinds } from '@omne-harness/identity'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import { MEMBERSHIP_ACTIVE, type OutsideFacts } from './schema.ts'
import {
  actingCaller,
  isTrue,
  liveCaller,
  oneRow,
  orderKeySql,
  rowsOf,
  text,
  type Executor,
} from './support.ts'

type Outcome = Readonly<{ outcome: string }>
const NOT_BOUND: Outcome = { outcome: 'not-bound' }

/** A binding stands while the credential it was made under does: one that was replaced takes it along. */
const STANDS = `EXISTS (SELECT 1 FROM id_credential c
  WHERE c.account = b.account AND c.revision = b.credential_revision)`

export function holderOf(port: Executor, platform: string, outside: string): string | undefined {
  const row = oneRow(
    port,
    `SELECT b.tenant_text AS tenant FROM id_bound_account b
      WHERE b.platform = ? AND b.outside = ? AND ${STANDS} LIMIT 1`,
    [platform, outside],
  )
  return row && text(row['tenant'])
}

export function accountOf(port: Executor, tenantText: string, platform: string) {
  const row = oneRow(
    port,
    `SELECT b.outside AS outside FROM id_bound_account b
      WHERE b.tenant_text = ? AND b.platform = ? AND ${STANDS} LIMIT 1`,
    [tenantText, platform],
  )
  return row && text(row['outside'])
}

export const boundOf = (port: Executor, tenantText: string) =>
  rowsOf(
    port,
    `SELECT b.platform AS platform, b.outside AS outside, b.bound_at AS bound_at
      FROM id_bound_account b WHERE b.tenant_text = ? AND ${STANDS} ORDER BY b.platform LIMIT 64`,
    [tenantText],
  ).map(row => ({
    platform: text(row['platform']),
    account: text(row['outside']),
    boundAt: text(row['bound_at']),
  }))

/** What a tenant identity bound, and the code that would bind, go in the commit that ends its membership. */
export function unbindAll(port: Executor, organization: string, account: string): void {
  for (const table of ['id_bound_account', 'id_binding_code'])
    port.execute(
      `DELETE FROM ${table} WHERE tenant_text =
        (SELECT tenant_text FROM id_membership WHERE organization = ? AND account = ?)`,
      [organization, account],
    )
}

type Facts<K extends OutsideFacts['kind']> = Extract<OutsideFacts, { kind: K }>

function begin(facts: Facts<'begin-binding'>, port: ParticipantPort): Outcome {
  const who = actingCaller(port, facts)
  if (who.kind !== 'caller') return { outcome: who.outcome }
  const member = oneRow(
    port,
    'SELECT 1 AS held FROM id_membership WHERE tenant_text = ? AND state = ? LIMIT 1',
    [who.selection, MEMBERSHIP_ACTIVE],
  )
  if (member === undefined) return { outcome: 'denied' }
  port.execute(
    `INSERT OR REPLACE INTO id_binding_code
      (tenant_text, platform, digest, login, credential_revision, expires_at)
      SELECT ?, ?, ?, ?, revision, ? FROM id_credential WHERE account = ?`,
    [who.selection, facts.platform, facts.codeDigest, facts.login, facts.expiresAt, who.account],
  )
  return { outcome: 'succeeded' }
}

function tryOf(port: Executor, facts: Facts<'complete-binding'>) {
  const row = oneRow(
    port,
    `SELECT wrong, rest_until IS NOT NULL AS rested, ${orderKeySql('rest_until')} > ? AS resting
      FROM id_binding_try WHERE platform = ? AND outside = ? LIMIT 1`,
    [facts.nowKey, facts.platform, facts.outside],
  )
  return {
    wrong: row === undefined || isTrue(row['rested']) ? 0 : Number(row['wrong']),
    resting: isTrue(row?.['resting']),
  }
}

function wrongCode(facts: Facts<'complete-binding'>, port: Executor, before: number): Outcome {
  const wrong = before + 1
  port.execute(
    `DELETE FROM id_binding_try WHERE ${orderKeySql('tried_at')} <= ?
      AND (rest_until IS NULL OR ${orderKeySql('rest_until')} <= ?)`,
    [facts.forgetKey, facts.nowKey],
  )
  port.execute(
    `INSERT INTO id_binding_try (platform, outside, wrong, rest_until, tried_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (platform, outside) DO UPDATE
      SET wrong = excluded.wrong, rest_until = excluded.rest_until, tried_at = excluded.tried_at`,
    [
      facts.platform,
      facts.outside,
      wrong,
      wrong < Number(facts.tries) ? null : facts.restUntil,
      facts.boundAt,
    ],
  )
  return NOT_BOUND
}

function complete(facts: Facts<'complete-binding'>, port: ParticipantPort): Outcome {
  const { platform, outside } = facts
  const { wrong, resting } = tryOf(port, facts)
  if (resting) return NOT_BOUND
  const row = oneRow(
    port,
    `SELECT k.tenant_text AS tenant, k.platform AS platform, ${orderKeySql('k.expires_at')} <= ? AS late,
        t.account AS account, c.revision AS revision, k.login AS login
      FROM id_binding_code k JOIN id_tenant t ON t.tenant_text = k.tenant_text
      JOIN id_credential c ON c.account = t.account AND c.revision = k.credential_revision
      WHERE k.digest = ? LIMIT 1`,
    [facts.nowKey, facts.codeDigest],
  )
  const isAskersStill =
    row !== undefined && liveCaller(port, text(row['login']), facts.nowKey).kind === 'caller'
  const code = isAskersStill && {
    tenant: text(row['tenant']),
    platform: text(row['platform']),
    late: isTrue(row['late']),
  }
  const holder = holderOf(port, platform, outside)
  if (!isAskersStill || !code || !codeBinds({ code, platform, holder, resting }))
    return wrongCode(facts, port, wrong)
  port.execute(
    `DELETE FROM id_bound_account
      WHERE (platform = ? AND outside = ?) OR (tenant_text = ? AND platform = ?)`,
    [platform, outside, code.tenant, platform],
  )
  port.execute(
    `INSERT INTO id_bound_account
      (platform, outside, tenant_text, account, credential_revision, bound_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      platform,
      outside,
      code.tenant,
      text(row['account']),
      row['revision'] as bigint,
      facts.boundAt,
    ],
  )
  port.execute('DELETE FROM id_binding_code WHERE tenant_text = ?', [code.tenant])
  port.execute('DELETE FROM id_binding_try WHERE platform = ? AND outside = ?', [platform, outside])
  return { outcome: 'bound' }
}

function remove(facts: Facts<'remove-binding'>, port: ParticipantPort): Outcome {
  const who = actingCaller(port, facts)
  if (who.kind !== 'caller') return { outcome: who.outcome }
  const stood = accountOf(port, who.selection, facts.platform) !== undefined
  port.execute('DELETE FROM id_bound_account WHERE tenant_text = ? AND platform = ?', [
    who.selection,
    facts.platform,
  ])
  port.execute('DELETE FROM id_binding_code WHERE tenant_text = ? AND platform = ?', [
    who.selection,
    facts.platform,
  ])
  return { outcome: stood ? 'succeeded' : 'no-change' }
}

function spoil({ codeDigest }: Facts<'spoil-code'>, port: ParticipantPort): Outcome {
  const found = oneRow(port, 'SELECT 1 AS held FROM id_binding_code WHERE digest = ? LIMIT 1', [
    codeDigest,
  ])
  port.execute('DELETE FROM id_binding_code WHERE digest = ?', [codeDigest])
  return { outcome: found === undefined ? 'no-change' : 'spoiled' }
}

export function outsideAccount(facts: OutsideFacts, port: ParticipantPort): Outcome {
  switch (facts.kind) {
    case 'begin-binding':
      return begin(facts, port)
    case 'complete-binding':
      return complete(facts, port)
    case 'remove-binding':
      return remove(facts, port)
    case 'spoil-code':
      return spoil(facts, port)
  }
}
