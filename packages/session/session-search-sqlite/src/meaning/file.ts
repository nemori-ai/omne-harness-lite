import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileOf } from '../files.ts'

/** What the vectors were made with; made with something else, they are made anew. */
export type MadeWith = Readonly<{ model: string; layout: number }>

/** While a tenant goes from one process to another, both may have the file open for a moment. */
const HANDED_OVER_MS = 2000
const NAME = /^n(\d+)\.db/u
const nameOf = (generation: number): string => `n${String(generation)}.db`

/** The vectors of one generation of the index lie in a file of their own beside it: the index neither knows nor needs it. */
export function openVectors(directory: string, generation: number, made: MadeWith): DatabaseSync {
  const file = join(directory, nameOf(generation))
  const stamp = JSON.stringify(made)
  const opened = () => {
    const db = new DatabaseSync(file, { timeout: HANDED_OVER_MS })
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
    db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT')
    // An empty `pieces`: the message was looked at and says nothing by itself. By place, not by id: rows come newest first,
    // and a key that falls leaves every page half empty.
    db.exec(
      'CREATE TABLE IF NOT EXISTS vectors (place INTEGER PRIMARY KEY, id INTEGER NOT NULL, pieces BLOB NOT NULL) STRICT',
    )
    db.prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES ('made', ?)`).run(stamp)
    return db
  }
  const db = opened()
  if (db.prepare(`SELECT value FROM meta WHERE key = 'made'`).get()!['value'] === stamp) return db
  db.close()
  removeFile(directory, nameOf(generation))
  return opened()
}

function removeFile(directory: string, name: string): void {
  for (const suffix of ['', '-wal', '-shm']) rmSync(join(directory, name + suffix), { force: true })
}

/** Drops the vectors of generations whose index is gone. */
export function dropLeftVectors(directory: string): void {
  if (!existsSync(directory)) return
  for (const name of readdirSync(directory)) {
    const generation = NAME.exec(name)?.[1]
    if (generation !== undefined && !existsSync(fileOf(directory, Number(generation))))
      rmSync(join(directory, name), { force: true })
  }
}

/** Drops all vectors there are of a tenant. */
export function dropVectors(directory: string): void {
  if (!existsSync(directory)) return
  for (const name of readdirSync(directory))
    if (NAME.test(name)) rmSync(join(directory, name), { force: true })
}
