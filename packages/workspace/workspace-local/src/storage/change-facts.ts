import type { ChangeHead, ChangeRecord, StoredChanges, WorkspaceTxn } from '@omne-harness/workspace'
import type { ChangedFile } from '@omne-harness/workspace-contract'
import type { QueryRows } from '@omne-harness/sql-contract/worker'
import { CHANGE_HEADS_TABLE, CHANGES_TABLE } from './schema.ts'
import { count, select, text, type SqlPort } from './sql-port.ts'

type Row = QueryRows['rows'][number]

const CHANGE = `SELECT instance, position, tenant, id, at_ms, expires_ms, reference, name, files, overwritten, leftover FROM ${CHANGES_TABLE}`
const changeOf = (row: Row): ChangeRecord => ({
  instance: text(row[0]),
  position: count(row[1]),
  tenant: text(row[2]),
  id: text(row[3]),
  atMs: count(row[4]),
  expiresAtMs: count(row[5]),
  by: { reference: text(row[6]), name: text(row[7]) },
  files: JSON.parse(text(row[8])) as readonly ChangedFile[],
  overwritten: row[9] === null ? null : text(row[9]),
  leftover: row[10] === null ? null : text(row[10]),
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
): Pick<
  WorkspaceTxn,
  'changeHead' | 'change' | 'insertChange' | 'skipChange' | 'forgetChanges'
> => ({
  changeHead: instance => headOf(port, instance),
  change(tenant, id) {
    const [row] = select(port, `${CHANGE} WHERE tenant = ? AND id = ?`, [tenant, id])
    return row === undefined ? null : changeOf(row)
  },
  insertChange({ instance, position, tenant, id, atMs, expiresAtMs, by, files, ...aside }) {
    port.execute(
      `INSERT INTO ${CHANGES_TABLE} (instance, position, tenant, id, at_ms, expires_ms, reference, name, files, overwritten, leftover) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        aside.overwritten,
        aside.leftover,
      ],
    )
    port.execute(
      `INSERT INTO ${CHANGE_HEADS_TABLE} (instance, latest, forgotten) VALUES (?, ?, 0) ON CONFLICT(instance) DO UPDATE SET latest = excluded.latest`,
      [instance, position],
    )
  },
  skipChange(instance, position) {
    port.execute(
      `INSERT INTO ${CHANGE_HEADS_TABLE} (instance, latest, forgotten) VALUES (?, ?, ?) ON CONFLICT(instance) DO UPDATE SET latest = excluded.latest, forgotten = excluded.forgotten`,
      [instance, position, position],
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

export function storedChange(
  port: SqlPort,
  tenant: string,
  id: string,
  atMs: string,
): ChangeRecord | null {
  const found = changeFacts(port).change(tenant, id)
  return found === null || found.expiresAtMs <= Number(atMs) ? null : found
}

/** Changes may be recorded late: every one of the instance is looked at, by its time alone. */
export function changesFrom(port: SqlPort, instance: string, atMs: string): number {
  const [first] = port.execute(
    `SELECT MIN(position) FROM ${CHANGES_TABLE} WHERE instance = ? AND at_ms >= ?`,
    [instance, Number(atMs)],
  ).rows
  const position = first?.[0]
  return position === null || position === undefined
    ? headOf(port, instance).latest
    : count(position) - 1
}

/** It costs what the page asked for costs, however many are kept. */
export function storedChanges(
  port: SqlPort,
  instance: string,
  ...numbers: string[]
): StoredChanges {
  const [after = 0, limit = 0, atMs = 0] = numbers.map(Number)
  const page = port
    .execute(`${CHANGE} WHERE instance = ? AND position > ? ORDER BY position LIMIT ?`, [
      instance,
      after,
      limit,
    ])
    .rows.map(changeOf)
  const isOver = ({ expiresAtMs }: ChangeRecord): boolean => expiresAtMs <= atMs
  const { latest, forgotten } = headOf(port, instance)
  return {
    changes: page.filter(change => !isOver(change)),
    position: page.at(-1)?.position ?? latest,
    latest,
    forgotten: Math.max(forgotten, page.findLast(isOver)?.position ?? 0),
  }
}
