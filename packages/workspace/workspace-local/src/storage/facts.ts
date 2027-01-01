import type {
  InstanceRecord,
  Membership,
  OperationRecord,
  WorkspaceRecord,
  CopySources,
  WorkspaceState,
  WorkspaceTxn,
} from '@omne-harness/workspace'
import type {
  InstanceId,
  Json,
  OperationKind,
  Relation,
  RulesReach,
  TypeName,
} from '@omne-harness/workspace-contract'
import type { QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'
import { changeFacts } from './change-facts.ts'
import { copyFacts } from './copy-facts.ts'
import { SOURCES_TABLE } from './schema.ts'
import { sourceFacts } from './source-facts.ts'
import { count, select, text, type SqlPort } from './sql-port.ts'

type Row = QueryRows['rows'][number]

function relationOf(role: unknown, superAdmin: unknown): Relation {
  if (role === 'owner') return { role: 'owner' }
  if (role === 'participant') return { role: 'participant', superAdmin: count(superAdmin) === 1 }
  throw new Error('a stored relation has an unknown role')
}

const workspaceOf = (row: Row): WorkspaceRecord => ({
  workspace: text(row[0]),
  type: text(row[1]) as TypeName,
  revision: count(row[2]),
})

const INSTANCE =
  'SELECT instance, workspace, node, occupancy, address, material, active FROM ws_instances'
const instanceOf = (row: Row): InstanceRecord => ({
  instance: text(row[0]) as InstanceId,
  workspace: text(row[1]),
  node: text(row[2]),
  occupancy: text(row[3]),
  address: text(row[4]),
  material: JSON.parse(text(row[5])) as Json,
  state: count(row[6]) === 1 ? 'active' : 'dissociated',
})

const one = <T>(rows: QueryRows['rows'], read: (row: Row) => T): T | null =>
  rows[0] === undefined ? null : read(rows[0])

const WORKSPACE = 'SELECT workspace, type, revision FROM ws_workspaces WHERE workspace = ?'
const RELATION = 'SELECT role, super_admin FROM ws_relations WHERE workspace = ? AND tenant = ?'
const REACH = 'SELECT rules_everywhere FROM ws_relations WHERE workspace = ? AND tenant = ?'
const reachOf = (stored: unknown): RulesReach => (Number(stored) === 1 ? 'everywhere' : 'own-files')
const SOURCE = `SELECT count FROM ${SOURCES_TABLE}`
const BUMP = `INSERT INTO ${SOURCES_TABLE} (workspace, tenant, count)`
const COUNTED = 'ON CONFLICT(workspace, tenant) DO UPDATE SET count = count + 1'

export function sqlTxn(port: SqlPort): WorkspaceTxn {
  const run = (sql: string, params: readonly SqlValue[]) => void port.execute(sql, params)
  return {
    operation: (tenant, operation) =>
      one(
        select(
          port,
          'SELECT kind, digest, value FROM ws_operations WHERE tenant = ? AND operation = ?',
          [tenant, operation],
        ),
        (row): OperationRecord => ({
          tenant,
          operation,
          kind: text(row[0]) as OperationKind,
          digest: text(row[1]),
          value: JSON.parse(text(row[2])) as Json,
        }),
      ),
    insertOperation: ({ tenant, operation, kind, digest, value }) =>
      run(
        'INSERT INTO ws_operations (tenant, operation, kind, digest, value) VALUES (?, ?, ?, ?, ?)',
        [tenant, operation, kind, digest, JSON.stringify(value)],
      ),
    forgetOperation: (tenant, kind, value) =>
      run('DELETE FROM ws_operations WHERE tenant = ? AND kind = ? AND value = ?', [
        tenant,
        kind,
        JSON.stringify(value),
      ]),
    workspace: workspace => one(select(port, WORKSPACE, [workspace]), workspaceOf),
    insertWorkspace: ({ workspace, type, revision }) =>
      run('INSERT INTO ws_workspaces (workspace, type, revision) VALUES (?, ?, ?)', [
        workspace,
        type,
        revision,
      ]),
    setRevision: (workspace, revision) =>
      run('UPDATE ws_workspaces SET revision = ? WHERE workspace = ?', [revision, workspace]),
    relation: (workspace, tenant) =>
      one(select(port, RELATION, [workspace, tenant]), row => relationOf(row[0], row[1])),
    putRelation: (workspace, tenant, relation) =>
      run(
        'INSERT INTO ws_relations (workspace, tenant, role, super_admin) VALUES (?, ?, ?, ?) ON CONFLICT(workspace, tenant) DO UPDATE SET role = excluded.role, super_admin = excluded.super_admin',
        [
          workspace,
          tenant,
          relation.role,
          relation.role === 'participant' && relation.superAdmin ? 1 : 0,
        ],
      ),
    rulesReach: (workspace, tenant) =>
      one(select(port, REACH, [workspace, tenant]), row => reachOf(row[0])) ?? 'own-files',
    setRulesReach: (workspace, tenant, rules) =>
      run('UPDATE ws_relations SET rules_everywhere = ? WHERE workspace = ? AND tenant = ?', [
        rules === 'everywhere' ? 1 : 0,
        workspace,
        tenant,
      ]),
    endRelation: (workspace, tenant) =>
      run('DELETE FROM ws_relations WHERE workspace = ? AND tenant = ?', [workspace, tenant]),
    endRelations: workspace => run('DELETE FROM ws_relations WHERE workspace = ?', [workspace]),
    sourceRevision: (workspace, tenant) =>
      one(select(port, `${SOURCE} WHERE workspace = ? AND tenant = ?`, [workspace, tenant]), row =>
        count(row[0]),
      ) ?? 0,
    bumpSource: (workspace, tenant) =>
      run(`${BUMP} VALUES (?, ?, 1) ${COUNTED}`, [workspace, tenant]),
    bumpSources: workspace =>
      run(`${BUMP} SELECT workspace, tenant, 1 FROM ws_relations WHERE workspace = ? ${COUNTED}`, [
        workspace,
      ]),
    instance: instance =>
      one(select(port, `${INSTANCE} WHERE instance = ?`, [instance]), instanceOf),
    occupant: (node, occupancy) =>
      one(
        select(port, `${INSTANCE} WHERE node = ? AND occupancy = ? AND active = 1`, [
          node,
          occupancy,
        ]),
        instanceOf,
      ),
    insertInstance: ({ instance, workspace, node, occupancy, address, material, state }) =>
      run(
        'INSERT INTO ws_instances (instance, workspace, node, occupancy, address, material, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          instance,
          workspace,
          node,
          occupancy,
          address,
          JSON.stringify(material),
          state === 'active' ? 1 : 0,
        ],
      ),
    placeInstance: (instance, { occupancy, material }) =>
      run('UPDATE ws_instances SET occupancy = ?, material = ? WHERE instance = ?', [
        occupancy,
        JSON.stringify(material),
        instance,
      ]),
    setInstanceState: (instance, state) =>
      run('UPDATE ws_instances SET active = ? WHERE instance = ?', [
        state === 'active' ? 1 : 0,
        instance,
      ]),
    dissociateInstances: workspace =>
      run('UPDATE ws_instances SET active = 0 WHERE workspace = ? AND active = 1', [workspace]),
    ...sourceFacts(port),
    ...changeFacts(port),
    ...copyFacts(port),
  }
}

const MEMBERSHIP =
  'SELECT w.workspace, w.type, w.revision, r.role, r.super_admin, r.rules_everywhere FROM ws_relations r JOIN ws_workspaces w ON w.workspace = r.workspace WHERE r.tenant = ?'
const membershipOf = (row: Row): Membership => ({
  workspace: workspaceOf(row),
  relation: relationOf(row[3], row[4]),
  rules: reachOf(row[5]),
})

const COPY_SOURCES = `
WITH RECURSIVE above(copy, source, step) AS (
  SELECT c.copy, c.source, 0 FROM ws_copies c JOIN ws_instances i ON i.instance = c.copy AND i.active = 1 WHERE c.workspace = ?
  UNION ALL SELECT a.copy, c.source, a.step + 1 FROM above a JOIN ws_copies c ON c.copy = a.source
)
SELECT a.copy, COALESCE(c.directory, i.address) FROM above a
LEFT JOIN ws_copies c ON c.copy = a.source LEFT JOIN ws_instances i ON i.instance = a.source
ORDER BY a.copy, a.step`

function copySourcesOf(port: SqlPort, workspace: string): readonly CopySources[] {
  const above = new Map<string, string[]>()
  for (const [copy, directory] of select(port, COPY_SOURCES, [workspace]))
    above.set(text(copy), [...(above.get(text(copy)) ?? []), text(directory)])
  return [...above].map(([copy, directories]) => ({ copy: copy as InstanceId, directories }))
}

/** A workspace as one tenant sees it. Without a relation it reads the same as one that does not exist. */
export function stateOf(port: SqlPort, tenant: string, workspace: string): WorkspaceState | null {
  const found = one(
    select(port, `${MEMBERSHIP} AND r.workspace = ?`, [tenant, workspace]),
    membershipOf,
  )
  if (found === null) return null
  const active = `${INSTANCE} WHERE workspace = ? AND active = 1 ORDER BY rowid`
  const instances = select(port, active, [workspace]).map(instanceOf)
  return { ...found, instances, copies: copySourcesOf(port, workspace) }
}

export function membershipsOf(port: SqlPort, tenant: string): Membership[] {
  return select(port, `${MEMBERSHIP} ORDER BY w.workspace`, [tenant]).map(membershipOf)
}
