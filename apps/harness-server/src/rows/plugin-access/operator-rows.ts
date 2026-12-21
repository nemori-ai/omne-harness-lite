import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type {
  AgreedRow,
  OperatorRows,
  OperatorRowStanding,
  RowChange,
} from '@omne-harness/plugin-access'
import { askControl } from '../../control-port.ts'
import { readSettings, writeSettings, type ExternalRowSetting } from '../../local/settings.ts'

type Line = Readonly<Record<string, unknown>>

export type LocalOperatorRows = Readonly<{
  /** The state directory of the serving process: its control port takes the change. */
  stateRoot: string
  /** The settings of this machine's server: a row stays added across starts once it is there. */
  settingsFile: string
  /** Where the rows people agreed to are kept, one directory per row and pin, and a state directory per row. */
  directory: string
}>

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
/** A pin as the package wrote it: the digest of the row's manifest, with or without its algorithm named. */
const hexOf = (pin: string): string => pin.replace(/^sha256:/u, '')

/**
 * The operator rows of the one-person profile: the person signed in is the operator of this deployment,
 * so what they agree to on a plugin's page is added as the operator adds an external row by hand
 * (`harness-server external add`): judged by the same admission, mounted while running, and kept in the
 * settings. A row of the same id the settings hold from elsewhere is the operator's, and is not touched.
 */
export function localOperatorRows(
  where: LocalOperatorRows,
  ask: (stateRoot: string, asking: Line) => Promise<readonly Line[]> = askControl,
): OperatorRows {
  const placeOf = (id: string, pin: string) =>
    join(where.directory, `${id}-${hexOf(pin).slice(0, 12)}`)
  const stateOf = (id: string) => join(where.directory, `${id}-state`)
  const settings = () => {
    const read = readSettings(where.settingsFile)
    if (read.kind !== 'read') throw new Error(`the settings cannot be read: ${read.kind}`)
    return read.settings
  }
  const held = (id: string) => (settings().externalRows ?? []).find(row => row.id === id)
  const keep = (rows: readonly ExternalRowSetting[]) => {
    const { externalRows: _, ...rest } = settings()
    writeSettings(
      where.settingsFile,
      rows.length === 0 ? rest : { ...rest, externalRows: [...rows] },
      () => {},
    )
  }
  const result = (lines: readonly Line[]) => lines.findLast(line => line['kind'] === 'result')

  async function running(id: string): Promise<Pick<OperatorRowStanding, 'running' | 'detail'>> {
    const lines = await ask(where.stateRoot, { op: 'status' }).catch(() => undefined)
    const status = lines?.find(line => line['kind'] === 'status')
    const rows = status?.['external']
    if (!Array.isArray(rows)) return { running: null, detail: null }
    const row = (rows as Line[]).find(each => each['id'] === id)
    if (row === undefined) return { running: 'no', detail: 'the serving process has not loaded it' }
    if (row['state'] === 'active') return { running: 'yes', detail: null }
    const why = [row['reason'], row['detail']].filter(each => typeof each === 'string').join(': ')
    return { running: 'no', detail: why === '' ? null : why }
  }

  async function standing(id: string, pin: string): Promise<OperatorRowStanding> {
    const row = held(id)
    if (row === undefined) return { state: 'absent', running: null, detail: null }
    const state = row.directory === placeOf(id, pin) ? 'added' : 'other'
    return { state, ...(await running(id)) }
  }

  /** Writes the files once per pin; a directory that is there was written whole, by the rename. */
  function placed(row: AgreedRow): string | RowChange {
    const manifest = row.files.find(file => file.path === 'manifest.json')
    if (manifest === undefined || sha256(manifest.bytes) !== hexOf(row.pin))
      return {
        kind: 'refused',
        reason: 'pin',
        detail: 'the manifest of the row is not the one agreed to',
      }
    const target = placeOf(row.id, row.pin)
    if (existsSync(target)) return target
    const partial = `${target}.partial`
    rmSync(partial, { recursive: true, force: true })
    for (const file of row.files) {
      const path = join(partial, file.path)
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      writeFileSync(path, file.bytes, { mode: 0o600 })
    }
    renameSync(partial, target)
    return target
  }

  return {
    here: () => 'consent',
    standing,
    async add(row) {
      const before = held(row.id)
      if (before !== undefined && before.directory !== placeOf(row.id, row.pin))
        return {
          kind: 'refused',
          reason: 'other',
          detail: `this server already holds a row named ${row.id} from ${before.directory}; take it away first`,
        }
      mkdirSync(where.directory, { recursive: true, mode: 0o700 })
      const target = placed(row)
      if (typeof target !== 'string') return target
      mkdirSync(stateOf(row.id), { recursive: true, mode: 0o700 })
      const setting = { id: row.id, directory: target, config: { stateDirectory: stateOf(row.id) } }
      if (before === undefined) {
        const lines = await ask(where.stateRoot, {
          op: 'external',
          action: 'add',
          ...setting,
          allowed: [...row.requires],
        })
        const told = result(lines)
        if (told?.['outcome'] !== 'added')
          return {
            kind: 'refused',
            reason: String(told?.['reason'] ?? 'not-added'),
            detail: String(told?.['detail'] ?? 'the serving process did not add it'),
          }
        keep([...(settings().externalRows ?? []), setting])
      }
      return { kind: 'done', standing: await standing(row.id, row.pin) }
    },
    async remove(id, pin) {
      const before = held(id)
      if (before === undefined) return { kind: 'done', standing: await standing(id, pin) }
      if (before.directory !== placeOf(id, pin))
        return {
          kind: 'refused',
          reason: 'other',
          detail: `the row named ${id} this server holds came from ${before.directory}, not from this plugin`,
        }
      const told = result(await ask(where.stateRoot, { op: 'external', action: 'remove', id }))
      if (told?.['outcome'] !== 'removed' && told?.['reason'] !== 'unknown-row')
        return {
          kind: 'refused',
          reason: String(told?.['reason'] ?? 'not-removed'),
          detail: String(told?.['detail'] ?? 'the serving process did not take it away'),
        }
      keep((settings().externalRows ?? []).filter(row => row.id !== id))
      return { kind: 'done', standing: await standing(id, pin) }
    },
  }
}
