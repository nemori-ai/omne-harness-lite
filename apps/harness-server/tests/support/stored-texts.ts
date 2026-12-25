import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { unpackText } from '@omne-harness/sql-contract/worker'

export function filesUnder(root: string, wanted: (name: string) => boolean): string[] {
  const found: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (wanted(entry.name)) found.push(path)
    }
  }
  walk(root)
  return found
}

/** The texts one stored value may be read as: packed text unpacked, other bytes as they are. */
export function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (!(value instanceof Uint8Array)) return []
  const bytes = Buffer.from(value).toString('latin1')
  try {
    return [bytes, unpackText(value)]
  } catch {
    return [bytes]
  }
}

/** Every value every table of the storage holds, as text: packed text unpacked, other bytes as they are. */
export function storedTexts(storageRoot: string): string[] {
  const texts: string[] = []
  for (const file of filesUnder(storageRoot, name => /\.(sqlite|db)$/u.test(name))) {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
      for (const { name } of tables)
        for (const row of db.prepare(`SELECT * FROM "${String(name)}"`).all())
          texts.push(...Object.values(row).flatMap(textsIn))
    } finally {
      db.close()
    }
  }
  return texts
}
