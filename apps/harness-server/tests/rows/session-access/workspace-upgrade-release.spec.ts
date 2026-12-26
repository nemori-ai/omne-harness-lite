// @module-tag slow
// Starts the release tree on a store as the release before attached workspaces were written down left it, and reads the list of sessions as a client does.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { packText, unpackText } from '@omne-harness/sql-contract/worker'
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { drbsAs } from '../drb-resources/person.ts'
import { cliOk, plannedModel } from '../../support/planned-model.ts'
import { onReleaseTreeRuns, sqliteFiles, type ReleaseTree } from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  type RegisteredWorkspace,
} from '../../support/workspaces.ts'

function withoutAttached(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutAttached)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'attached' && key !== 'attachedBefore')
      .map(([key, member]) => [key, withoutAttached(member)]),
  )
}

/** No column on the list, no ledger row, another version, and nothing attached in what a session's store holds of it; the sessions its list has. */
function asBefore(file: string): readonly string[] {
  const db = new DatabaseSync(file)
  const holds = (table: string) =>
    db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(table) !== undefined
  const strip = (table: string, column: string) => {
    for (const { held } of db.prepare(`SELECT ${column} AS held FROM ${table}`).all()) {
      const packed = held instanceof Uint8Array
      const text = packed ? unpackText(held) : String(held)
      const stripped = JSON.stringify(withoutAttached(JSON.parse(text)))
      db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(
        packed ? packText(stripped) : stripped,
        held!,
      )
    }
  }
  try {
    if (holds('sl_state')) {
      strip('sl_directory_cache', 'state')
      strip('sl_state', 'snapshot')
      db.exec("DELETE FROM sl_state_item WHERE path = 'creation.attached'")
      strip('sl_state_item', 'value')
    }
    if (!holds('sl_session_list')) return []
    const columns = db.prepare('PRAGMA table_info(sl_session_list)').all()
    if (!columns.some(column => column['name'] === 'attached')) return []
    db.exec(
      "DROP INDEX sl_session_list_drb_idx; ALTER TABLE sl_session_list DROP COLUMN selected_drb; ALTER TABLE sl_session_list DROP COLUMN attached; DELETE FROM _sql_migration WHERE owner = 'session.directory' AND id IN ('003-attached', '004-selected-drb'); UPDATE _sql_registration SET combination_version = 'session-composite/53' WHERE combination_version LIKE 'session-composite/%'",
    )
    return db
      .prepare('SELECT session FROM sl_session_list')
      .all()
      .map(row => String(row['session']))
  } finally {
    db.close()
  }
}

type Resource = NonNullable<
  Parameters<ReleaseTree['clients']['session']['create-session']>[0]['resource']
>

async function listed(tree: ReleaseTree, workspace: string | null) {
  const answer = await tree.clients.session['list-sessions']({
    tenant: tree.registrar().tenant,
    cursor: null,
    workspace,
    withWorkspaces: true,
  })
  if (answer.outcome !== 'succeeded') throw new Error(JSON.stringify(answer))
  const { sessions, completeness, workspaces, moreWorkspaces } = answer.body
  const rows = Object.fromEntries(sessions.map(each => [each.session, each.workspaces]))
  return { rows, completeness, workspaces, moreWorkspaces }
}

it(
  'a session that worked in a workspace before the upgrade is on the list in that workspace after it, one of a DRB is said not to be known; the same choice made again writes the names down',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'workspace-upgrade-')))
    const reverted: string[] = []
    let shop: RegisteredWorkspace
    let [direct, through, none, drb] = ['', '', '', '']
    const options = {
      script: plannedModel,
      beforeRun: async (run: number, storageRoot: string) => {
        if (run === 1) reverted.push(...sqliteFiles(storageRoot).flatMap(asBefore))
      },
    }
    await onReleaseTreeRuns(options, [
      async tree => {
        shop = await registeredProject(tree, base, 'shop')
        drb = await drbOfWorkspaces(tree, [shop, await registeredProject(tree, base, 'docs')])
        const create = async (resource?: Resource) => {
          const made = await tree.clients.session['create-session']({
            createCallId: randomUUID(),
            definition: 'coding',
            purpose: 'a test',
            ...(resource === undefined ? {} : { resource }),
          })
          if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
          return String(made.body.session)
        }
        const { workspace, instance } = shop
        direct = await create({ kind: 'workspace', workspace, instance })
        through = await create({ kind: 'drb', drb })
        none = await create()
      },
      async tree => {
        expect(reverted.toSorted()).toEqual([direct, through, none].toSorted())
        const unnamed = { workspace: shop.workspace, name: null }
        const all = await listed(tree, null)
        expect(all).toEqual({
          rows: { [direct]: [unnamed], [through]: undefined, [none]: [] },
          completeness: 'complete',
          workspaces: [unnamed],
          moreWorkspaces: true,
        })
        const narrowed = await listed(tree, shop.workspace)
        expect(narrowed).toMatchObject({ rows: { [direct]: [unnamed] }, completeness: 'partial' })
        expect(Object.keys(narrowed.rows)).toEqual([direct])

        const shown = await drbsAs(tree, tree.home, 6)('show', { drb })
        expect(shown.body['users']).toMatchObject({ value: [{ ref: through }] })

        const select = async (session: string, ...target: readonly string[]) =>
          cliOk(tree, [
            'select-resource',
            '--session',
            session,
            '--tenant',
            savedTenant(tree.home),
            ...target,
          ])
        await select(direct, ...shop.at)
        await select(through, '--drb', drb)
        const again = await listed(tree, shop.workspace)
        expect(again.completeness).toBe('complete')
        expect(again.rows).toMatchObject({
          [direct]: [{ workspace: shop.workspace, name: 'shop' }],
          [through]: [{ name: 'shop' }, { name: 'docs' }],
        })
        expect(again).not.toHaveProperty('moreWorkspaces', true)
      },
    ])
  },
)
