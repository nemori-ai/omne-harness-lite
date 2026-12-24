import type { ChangeHead, ChangeRecord, StoredChanges, WorkspaceTxn } from '@omne-harness/workspace'
import type { ChangedFile } from '@omne-harness/workspace-contract'
import type { QueryRows } from '@omne-harness/sql-contract/worker'
import { CHANGE_HEADS_TABLE, CHANGES_TABLE } from './schema.ts'
import { count, select, text, type SqlPort } from './sql-port.ts'

type Row = QueryRows['rows'][number]

const CHANGE = `SELECT instance, position, tenant, id, at_ms, expires_ms, reference, name, files FROM ${CHANGES_TABLE}`
const changeOf = (row: Row): ChangeRecord => ({
  instance: text(row[0]),
  position: count(row[1]),
  tenant: text(row[2]),
  id: text(row[3]),
  atMs: count(row[4]),
  expiresAtMs: count(row[5]),
  by: { reference: text(row[6]), name: text(row[7]) },
  files: JSON.parse(text(row[8])) as readonly ChangedFile[],
})

function headOf(port: SqlPort, instance: string): ChangeHead {
  const [row] = select(
    port,
    `SELECT latest, forgotten FROM ${CHANGE_HEADS_TABLE} WHERE instance = ?`,
    [instance],
  )
  return row === undefined
    ? { latest: 0, forgotten: 0 }
    : { latest: count(row[0]), forgotten: count(row[1]) }
}

export const changeFacts = (
  port: SqlPort,
): Pick<WorkspaceTxn, 'changeHead' | 'change' | 'insertChange' | 'forgetChanges'> => ({
  changeHead: instance => headOf(port, instance),
  change(tenant, id) {
    const [row] = select(port, `${CHANGE} WHERE tenant = ? AND id = ?`, [tenant, id])
    return row === undefined ? null : changeOf(row)
  },
  insertChange({ instance, position, tenant, id, atMs, expiresAtMs, by, files }) {
    port.execute(
      `INSERT INTO ${CHANGES_TABLE} (instance, position, tenant, id, at_ms, expires_ms, reference, name, files) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        instance,
        position,
        tenant,
        id,
        atMs,
        expiresAtMs,
        by.reference,
        by.name,
        JSON.stringify(files),
      ],
    )
    port.execute(
      `INSERT INTO ${CHANGE_HEADS_TABLE} (instance, latest, forgotten) VALUES (?, ?, 0) ON CONFLICT(instance) DO UPDATE SET latest = excluded.latest`,
      [instance, position],
    )
  },
  forgetChanges(atMs, most) {
    const over = port.execute(
      `SELECT instance, position FROM ${CHANGES_TABLE} WHERE expires_ms <= ? ORDER BY expires_ms, instance, position LIMIT ?`,
      [atMs, most],
    ).rows
    for (const row of over) {
      const [instance, position] = [text(row[0]), count(row[1])]
      port.execute(`DELETE FROM ${CHANGES_TABLE} WHERE instance = ? AND position = ?`, [
        instance,
        position,
      ])
      port.execute(
        `UPDATE ${CHANGE_HEADS_TABLE} SET forgotten = ? WHERE instance = ? AND forgotten < ?`,
        [position, instance, position],
      )
    }
  },
})

export function storedChanges(
  port: SqlPort,
  instance: string,
  ...numbers: string[]
): StoredChanges {
  const [after = 0, limit = 0, atMs = 0] = numbers.map(Number)
  const changes = port
    .execute(
      `${CHANGE} WHERE instance = ? AND position > ? AND expires_ms > ? ORDER BY position LIMIT ?`,
      [instance, after, atMs, limit],
    )
    .rows.map(changeOf)
  const head = headOf(port, instance)
  const [over] = port.execute(
    `SELECT position FROM ${CHANGES_TABLE} WHERE instance = ? AND expires_ms <= ? ORDER BY position DESC LIMIT 1`,
    [instance, atMs],
  ).rows
  return {
    changes,
    latest: head.latest,
    forgotten: Math.max(head.forgotten, over === undefined ? 0 : count(over[0])),
  }
}
