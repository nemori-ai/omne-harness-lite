import { cpSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { DrbId, DrbServices, NewMember } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { drbTenantOf } from '../../src/rows/drb-session/targets.ts'
import { savedTenant } from '../r9/support.ts'
import { cliOk, type Acting } from './planned-model.ts'
import { sqliteFiles, type ReleaseTree } from './release-tree.ts'

export type RegisteredWorkspace = Readonly<{
  workspace: string
  instance: string
  directory: string
  at: readonly string[]
}>

/** A project directory of this name under `base`, registered as a workspace of the tenant that acts. */
export async function registeredProject(
  tree: Pick<Acting, 'cli'>,
  base: string,
  name: string,
): Promise<RegisteredWorkspace> {
  const directory = join(base, name)
  mkdirSync(directory)
  writeFileSync(join(directory, 'README.md'), `# ${name}\n`)
  const { body } = await cliOk(tree, ['workspace', 'register', directory])
  const { workspace, instance } = body as { workspace: string; instance: string }
  return {
    workspace,
    instance,
    directory,
    at: ['--workspace', workspace, '--instance', instance],
  }
}

let laid = 0

/** A copy of an instance as the workspace store has one once it is built, at a directory of this name under `base` that holds what the source holds. It is written into the database of the tree. */
export function laidCopy(
  tree: ReleaseTree,
  base: string,
  name: string,
  source: RegisteredWorkspace,
): RegisteredWorkspace {
  laid += 1
  const directory = join(base, name)
  cpSync(source.directory, directory, { recursive: true })
  const { dev, ino } = statSync(directory, { bigint: true })
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('the registrar has no tenant text')
  const { workspace } = source
  const copy = `wsi_${String(laid).padStart(26, '0')}`
  const start = '0'.repeat(40)
  const material = { scope: { root: directory }, rootIdentity: `${dev}:${ino}` }
  const db = databaseWith(tree.storageRoot, 'ws_copies')
  db.exec('BEGIN IMMEDIATE')
  db.prepare(
    'INSERT INTO ws_instances (instance, workspace, node, occupancy, address, material, active) SELECT ?, workspace, node, ?, ?, ?, 1 FROM ws_instances WHERE instance = ?',
  ).run(copy, directory, directory, JSON.stringify(material), source.instance)
  db.prepare(
    'INSERT INTO ws_copies (copy, workspace, tenant, line, source, start, base, name, branch, directory, state, is_open, why, last, changed_ms, is_cleared, laid_as) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 1, NULL, NULL, 1, 0, ?)',
  ).run(
    copy,
    workspace,
    tenant.value,
    `line-${copy}`,
    source.instance,
    start,
    start,
    name,
    directory,
    '{"kind":"open"}',
    'plain',
  )
  db.exec('COMMIT')
  db.close()
  return {
    workspace,
    instance: copy,
    directory,
    at: ['--workspace', workspace, '--instance', copy],
  }
}

/** The database under a storage root that has this table. */
function databaseWith(storageRoot: string, table: string): DatabaseSync {
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, { timeout: 5_000 })
    if (db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(table) !== undefined) return db
    db.close()
  }
  throw new Error(`no database has ${table}`)
}

const person = { kind: 'person', principal: 'registrar' } as const

function drbAsRegistrar(tree: ReleaseTree) {
  const services = tree.scope.get(drbKey) as DrbServices
  const { tenant, principal } = tree.registrar()
  return { services, asker: { tenant: drbTenantOf(tenant)!, principal } }
}

/** The DRB is released by the registrar of the tree: no session can select it from then on. */
export async function releaseDrb(tree: ReleaseTree, drb: string): Promise<void> {
  const { services, asker } = drbAsRegistrar(tree)
  const impact = await services.close.impact(asker, drb as DrbId, 'release')
  if (impact.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(impact)}`)
  const done = await services.close.release(asker, person, drb as DrbId, impact.value.basis)
  if (done.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(done)}`)
}

/** A workspace as a member of a DRB: the whole of it, or a directory under it; to read only when it says so. */
export type WorkspaceMember = RegisteredWorkspace &
  Readonly<{ subdirectory?: string; readonly?: true }>

/** The members of a DRB as the registrar of the tree reads them. */
export async function membersOfDrb(tree: ReleaseTree, drb: string) {
  const { services, asker } = drbAsRegistrar(tree)
  const read = await services.manage.show(asker, drb as DrbId)
  if (read.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(read)}`)
  return read.value.drb.definition.members
}

/** A DRB of these workspaces in this order, and then of what else it is given, made by the registrar of the tree; its identity. */
export async function drbOfWorkspaces(
  tree: ReleaseTree,
  members: readonly WorkspaceMember[],
  others: readonly NewMember[] = [],
): Promise<string> {
  const { services, asker } = drbAsRegistrar(tree)
  const made = await services.manage.create(asker, person, {
    title: 'workspaces together',
    purpose: 'a test',
    scope: '',
    members: [
      ...members.map(({ workspace, instance, subdirectory, readonly }, index) => ({
        ref: {
          kind: 'workspace',
          identity: workspace,
          scope: {
            instance,
            ...(subdirectory === undefined ? {} : { directory: subdirectory }),
            ...(readonly === undefined ? {} : { readonly }),
          },
        },
        role: { name: `workspace${String(index)}`, purpose: 'a directory to work in' },
      })),
      ...others,
    ],
    request: `drb-of-${members.map(({ instance, readonly }) => `${instance}${readonly ? 'r' : ''}`).join('-')}`,
  })
  if (made.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(made)}`)
  return made.value.drb.id
}

/** The resource a session stands at, as a client reads it. */
export const selectionOf = async (tree: ReleaseTree, session: string) =>
  (
    await cliOk(tree, [
      'read-resource-selection',
      '--session',
      session,
      '--tenant',
      savedTenant(tree.home),
    ])
  ).body

/** How many calls in these results were kept out of a file by the scope of the session. */
export const outsideFiles = (results: string): number =>
  results.match(
    / is outside the files of this session|: no workspace is attached that this session may /gu,
  )?.length ?? 0
