import { appendFile, mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { KeepRecord } from '@omne-harness/execution-environment-sandbox'
import { tenantCodec } from '@omne-harness/legal-identity'

const DAY_MS = 86_400_000
const FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)

/** The record of connections: one file a day, one line for each thing that happened, kept for so many days. */
export function connectionRecord(
  directory: string,
  days: number,
  now: () => number,
): Readonly<{ keep: KeepRecord; clear(): Promise<void> }> {
  /** Every connection waits for the place of the record, not only the one that came first. */
  let today: Readonly<{ day: string; ready: Promise<void> }> | undefined
  const clear = async () => {
    const oldest = dayOf(now() - days * DAY_MS)
    const names = await readdir(directory).catch(() => [])
    const over = names.filter(name => {
      const day = FILE.exec(name)?.[1]
      return day !== undefined && day < oldest
    })
    await Promise.all(over.map(name => rm(join(directory, name), { force: true })))
  }
  const begin = async () => {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    void clear()
  }
  return {
    clear,
    async keep(line, { tenant, origin, scope }) {
      const at = now()
      const day = dayOf(at)
      if (today?.day !== day) today = { day, ready: begin() }
      const { ready } = today
      await ready.catch((error: unknown) => {
        if (today?.ready === ready) today = undefined
        throw error
      })
      const whose = tenantCodec.encode(tenant)
      const told = {
        at: new Date(at).toISOString(),
        tenant: whose.ok ? whose.value : null,
        session: scope.ref,
        origin,
        ...line,
      }
      await appendFile(join(directory, `${day}.jsonl`), `${JSON.stringify(told)}\n`, {
        mode: 0o600,
      })
    },
  }
}
