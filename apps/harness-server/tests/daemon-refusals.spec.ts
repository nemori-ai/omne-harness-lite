// What a daemon says, and leaves behind, when it stops before it starts any child.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { runDaemon, type DaemonOptions } from '../src/daemon.ts'
import { DOMAIN_RULE } from '../src/rows/session-storage/config.ts'
import { openState } from '../src/state-open.ts'

const top = realpathSync(mkdtempSync(join(tmpdir(), 'daemon-refusals-')))
afterAll(() => rmSync(top, { recursive: true, force: true }))

const NOT_STARTED = {
  exitCode: 2,
  accepting: false,
  barrierCalls: 0,
  startedRows: [],
  appliedRows: [],
  implementations: { real: 0, 'contract-double': 0, 's0-double': 0 },
}

async function refused(stateRoot: string, rows: unknown[], more: Partial<DaemonOptions> = {}) {
  const said: string[] = []
  const records: unknown[] = []
  const result = await runDaemon({
    distribution: { rows },
    stateRoot,
    port: 0,
    stderr: (line: string) => said.push(line),
    write: (record: unknown) => records.push(record),
    ...more,
  } as unknown as DaemonOptions)
  return { result, said, records }
}

const row = (id: string, plugin: string, config: unknown = {}) => ({ id, plugin, config })
const stateDirectory = (name: string): string => {
  const root = join(top, name)
  mkdirSync(root)
  return root
}

describe('a daemon that does not get as far as its children', () => {
  it('names the row of a tree it cannot load, and takes nothing', async () => {
    const root = stateDirectory('unloadable')
    const { result, said, records } = await refused(root, [row('x', 'nope')])
    expect(result).toEqual(NOT_STARTED)
    expect(said).toEqual(['daemon: rows.0.plugin: plugin export "nope" is not in the allowlist'])
    expect(records).toEqual([])
    expect(existsSync(join(root, 'daemon-distribution.json'))).toBe(false)
  })

  it('loads the extra plugins and the two factory rows, and says why the state directory is refused', async () => {
    const file = join(top, 'a-file')
    writeFileSync(file, 'not a directory')
    const rows = [row('x', 'nope'), row('h', 'executionHost'), row('t', 'telemetry')]
    const { result, said, records } = await refused(file, rows, { extraPlugins: { nope: {} } })
    expect(result).toEqual(NOT_STARTED)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/^daemon: state-stamp-unreadable: /u)
    expect(records).toEqual([])
  })

  it('says why the tenant directory cannot be prepared, and lets the state directory go', async () => {
    const root = stateDirectory('no-storage')
    const session = row('session-storage', 'sessionStorageRow', {
      combinationVersion: '1',
      directoryFile: join(root, 'storage', 'directory.sqlite'),
      domainRule: DOMAIN_RULE,
    })
    const { result, said } = await refused(root, [row('storage', 'stubPlugin'), session])
    expect(result).toEqual(NOT_STARTED)
    expect(said).toEqual(['daemon: real directory requires a real storage row'])
    expect(existsSync(join(root, 'storage'))).toBe(false)
    const again = await openState(root, [], () => undefined)
    expect(again.kind).toBe('open')
    if (again.kind === 'open') again.lock.release()
  })
})
