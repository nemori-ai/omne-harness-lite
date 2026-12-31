// Preloaded into every process of the server under test: while the mark file is there, each statement the storage runs
// leaves one line in the log, so an idle window can be judged by what was done in it and not by how fast it went.
import { appendFileSync, existsSync } from 'node:fs'
import { DatabaseSync, StatementSync } from 'node:sqlite'

const mark = process.env.STORAGE_TOUCH_MARK
const log = process.env.STORAGE_TOUCH_LOG

if (mark !== undefined && log !== undefined) {
  const told = (owner, name, textOf) => {
    const run = owner[name]
    owner[name] = function (...args) {
      if (existsSync(mark))
        appendFileSync(log, `${JSON.stringify({ at: Date.now(), sql: textOf(this, args) })}\n`)
      return run.apply(this, args)
    }
  }
  told(DatabaseSync.prototype, 'exec', (_db, [sql]) => sql)
  for (const name of ['all', 'get', 'run', 'iterate'])
    told(StatementSync.prototype, name, statement => statement.sourceSQL)
}
