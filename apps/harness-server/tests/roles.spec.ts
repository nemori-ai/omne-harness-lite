import { describe, expect, test } from 'vitest'
import { ConfigError } from '../src/config-schema.ts'
import { declaredProfile, loadTree } from '../src/plugin-tree.ts'
import { rowsFor, rowsOf, rowsOfRole, unitOwnerOf } from '../src/roles.ts'
import { pluginRows, type PluginRow, type Role } from '../src/types.ts'

const allowlist = ['stubPlugin'] as const
const row = (id: string, roles?: readonly Role[]) => ({
  id,
  plugin: 'stubPlugin',
  config: {},
  ...(roles === undefined ? {} : { roles }),
})
const load = (distribution: unknown) => loadTree(distribution, undefined, allowlist)

function configError(run: () => unknown): ConfigError {
  try {
    run()
  } catch (error) {
    if (error instanceof ConfigError) return error
    throw error
  }
  throw new Error('expected ConfigError')
}

describe('the profile of a distribution', () => {
  test('defaults to single when the distribution says nothing', () => {
    expect(load({ rows: [row('a')] }).profile).toBe('single')
  })

  test('reads the daemon profile when the distribution names it', () => {
    expect(load({ profile: 'daemon', rows: [row('a')] }).profile).toBe('daemon')
  })

  test('rejects a profile it does not know', () => {
    const error = configError(() => load({ profile: 'cluster', rows: [row('a')] }))
    expect(error.code).toBe('invalid-config')
  })
})

describe('the profile a distribution declares, read before the tree is loaded', () => {
  test('is daemon only when the distribution is an object that names it', () => {
    expect(declaredProfile({ profile: 'daemon', rows: [] })).toBe('daemon')
    for (const given of [
      { rows: [] },
      { profile: 'single' },
      { profile: 'other' },
      null,
      'daemon',
      7,
    ])
      expect(declaredProfile(given), JSON.stringify(given)).toBe('single')
  })
})

describe('the roles of a row', () => {
  test('a row that names no role runs in the worker', () => {
    const tree = load({ rows: [row('a')] })
    expect(rowsOf(tree.rows[0]!)).toEqual(['worker'])
  })

  test('a row keeps the roles it names', () => {
    const tree = load({ rows: [row('a', ['daemon', 'storage'])] })
    expect(rowsOf(tree.rows[0]!)).toEqual(['daemon', 'storage'])
  })

  test('rejects a role it does not know', () => {
    const error = configError(() =>
      load({ rows: [row('a', ['foreman'] as unknown as readonly Role[])] }),
    )
    expect(error.code).toBe('invalid-config')
  })

  test('rejects an empty list of roles', () => {
    const error = configError(() => load({ rows: [row('a', [])] }))
    expect(error.code).toBe('invalid-config')
  })

  test('keeps the roles of a row the operator inserts', () => {
    const tree = loadTree(
      { rows: [row('a')] },
      { ops: [{ kind: 'insert', after: 'a', row: row('b', ['storage']) }] },
      allowlist,
    )
    expect(tree.rows.map(r => [r.id, rowsOf(r)])).toEqual([
      ['a', ['worker']],
      ['b', ['storage']],
    ])
  })
})

describe('rowsFor', () => {
  const rows = () =>
    pluginRows(
      load({
        profile: 'daemon',
        rows: [
          row('front', ['daemon']),
          row('store', ['storage']),
          row('work', ['worker']),
          row('both', ['daemon', 'worker']),
        ],
      }).rows,
    )

  test('takes exactly the rows that name the role', () => {
    expect(rowsFor('daemon', rows()).map(r => r.id)).toEqual(['front', 'both'])
    expect(rowsFor('storage', rows()).map(r => r.id)).toEqual(['store'])
    expect(rowsFor('worker', rows()).map(r => r.id)).toEqual(['work', 'both'])
  })

  test('takes a row that names no role as a worker row', () => {
    const tree = load({ rows: [row('a')] })
    expect(rowsFor('worker', pluginRows(tree.rows)).map(r => r.id)).toEqual(['a'])
    expect(rowsFor('daemon', pluginRows(tree.rows))).toEqual([])
  })
})

describe('the rows one process of a role assembles', () => {
  const tree = (): PluginRow[] =>
    [
      {
        id: 'storage',
        plugin: 'storageRow',
        config: { storageRoot: '/state/storage' },
        roles: ['storage'],
      },
      { id: 'session-storage', plugin: 'sessionStorageRow', config: { slot: 'local', keep: 1 } },
      {
        id: 'session-access',
        plugin: 'sessionAccessRow',
        config: { requestJournalFile: '/state/requests.jsonl' },
      },
      { id: 'server-entry', plugin: 'serverEntryRow', config: { listenPort: 7 } },
      { id: 'front', plugin: 'frontRow', config: {}, roles: ['daemon'] },
      { id: 'other', plugin: 'otherRow', config: { as: 'it is' } },
    ] as unknown as PluginRow[]
  const byId = (rows: readonly PluginRow[]) =>
    new Map<string, PluginRow>(rows.map(row => [String(row.id), row]))

  test('the storage service assembles exactly its own rows, as they are', () => {
    expect(rowsOfRole('storage', tree(), '/state', undefined)).toEqual([tree()[0]])
  })

  test('a worker starts its storage at its floor when the release states the worker slots of the machine, and not otherwise', () => {
    const limited = (): PluginRow[] =>
      tree().map(row =>
        row.plugin === 'storageRow'
          ? {
              ...row,
              config: { storageRoot: '/state/storage', reservedWriterSlots: 4, maxWorkers: 32 },
            }
          : row,
      )
    const storageOf = (distribution: unknown) =>
      byId(rowsOfRole('worker', limited(), '/state', 1, distribution)).get('storage')?.config
    expect(storageOf({ workerSlots: { total: 40 } })).toMatchObject({ workerLimit: 5 })
    expect(storageOf({})).not.toHaveProperty('workerLimit')
    expect(storageOf(undefined)).not.toHaveProperty('workerLimit')
    expect(
      byId(rowsOfRole('worker', tree(), '/state', 1, { workerSlots: { total: 40 } })).get('storage')
        ?.config,
    ).not.toHaveProperty('workerLimit')
  })

  test('the first worker asks the storage service, keeps its units itself, and listens on its own socket', () => {
    const rows = rowsOfRole('worker', tree(), '/state', 0)
    expect(rows.map(row => row.id)).toEqual([
      'storage',
      'session-storage',
      'session-access',
      'server-entry',
      'other',
    ])
    const made = byId(rows)
    expect(made.get('storage')).toEqual({
      id: 'storage',
      plugin: 'serviceStorageRow',
      roles: ['storage'],
      config: {
        socket: '/state/storage.sock',
        holder: 'worker-1',
        local: { storageRoot: '/state/storage' },
        unitPort: { prefix: '/state/', suffix: '.unit' },
      },
    })
    expect(made.get('session-storage')?.config).toEqual({
      slot: 'local',
      keep: 1,
      directoryService: { socket: '/state/storage.sock' },
    })
    expect(made.get('session-access')?.config).toEqual({
      requestJournalFile: '/state/requests.jsonl',
    })
    expect(made.get('server-entry')?.config).toEqual({
      listenPort: 7,
      listenPath: '/state/worker-0.sock',
      unitOwner: 'worker-1',
    })
    expect(made.get('other')).toEqual(tree()[5])
  })

  test('a later worker holds an execution slot, a request journal and a name of its own', () => {
    const made = byId(rowsOfRole('worker', tree(), '/state', 1))
    expect(made.get('storage')?.config).toMatchObject({ holder: 'worker-2' })
    expect(made.get('session-storage')?.config).toEqual({
      slot: 'local-2',
      keep: 1,
      directoryService: { socket: '/state/storage.sock' },
    })
    expect(made.get('session-access')?.config).toEqual({
      requestJournalFile: '/state/requests-2.jsonl',
    })
    expect(made.get('server-entry')?.config).toEqual({
      listenPort: 7,
      listenPath: '/state/worker-1.sock',
      unitOwner: 'worker-2',
    })
  })

  test('a worker beside other workers is told that others commit in the tenants it holds; alone it is not, and looks at no commit it made itself', () => {
    const rows = (): PluginRow[] =>
      [
        { id: 'work-unit', plugin: 'workUnitRow', config: { tickMs: 5000 } },
        { id: 'schedule', plugin: 'scheduleRow', config: { dispatch: { intervalMs: 5000 } } },
      ] as unknown as PluginRow[]
    const configs = (workers?: number) =>
      rowsOfRole('worker', rows(), '/state', 0, workers === undefined ? {} : { workers }).map(
        row => row.config,
      )
    const untouched = rows().map(row => row.config)
    expect(configs(2)).toEqual([{ tickMs: 5000, othersCommit: true, workers: 2 }, untouched[1]])
    expect(configs(4)).toEqual([{ tickMs: 5000, othersCommit: true, workers: 4 }, untouched[1]])
    expect(configs(1)).toEqual(untouched)
    expect(configs()).toEqual(untouched)
  })

  test('a later worker keeps what one process writes alone in places of its own: a staging area of the packages, the ledgers of commands and the floor of its plugins; the directory of the execution host belongs to the machine and stays one', () => {
    const shared = (): PluginRow[] =>
      [
        {
          id: 'tenant-assets',
          plugin: 'tenantAssetsRow',
          config: { packageRoot: '/state/assets' },
        },
        {
          id: 'loop-extension',
          plugin: 'loopExtensionRow',
          config: { commands: { stateDirectory: '/state/calls', workspace: '/work' } },
        },
        { id: 'loop-extension-bare', plugin: 'otherRow', config: {} },
        {
          id: 'plugin-server',
          plugin: 'pluginServerRow',
          config: { floorDirectory: '/state/plugin-floor' },
        },
        {
          id: 'execution-host',
          plugin: 'executionHostRow',
          config: { stateDirectory: '/state/host-files', screen: true },
        },
      ] as unknown as PluginRow[]
    expect(rowsOfRole('worker', shared(), '/state', 0)).toEqual(shared())
    expect(rowsOfRole('worker', shared(), '/state', undefined)).toEqual(shared())
    const made = byId(rowsOfRole('worker', shared(), '/state', 2))
    expect(made.get('tenant-assets')?.config).toEqual({
      packageRoot: '/state/assets',
      stagingArea: '3',
    })
    expect(made.get('loop-extension')?.config).toEqual({
      commands: { stateDirectory: '/state/calls-3', slotBase: '/state/calls', workspace: '/work' },
    })
    expect(made.get('loop-extension-bare')).toEqual(shared()[2])
    expect(made.get('plugin-server')?.config).toEqual({ floorDirectory: '/state/plugin-floor-3' })
    expect(made.get('execution-host')).toEqual(shared()[4])
    for (const config of [{}, null, { commands: {} }, { commands: { stateDirectory: 7 } }]) {
      const bare = [{ id: 'loop-extension', plugin: 'loopExtensionRow', config }] as PluginRow[]
      expect(rowsOfRole('worker', bare, '/state', 2)).toEqual(bare)
    }
  })

  test('names the slot after local when the row names none, and leaves a journal it was not given alone', () => {
    const bare = tree().map(row =>
      row.id === 'session-storage' || row.id === 'session-access' ? { ...row, config: {} } : row,
    ) as unknown as PluginRow[]
    const made = byId(rowsOfRole('worker', bare, '/state', 2))
    expect(made.get('session-storage')?.config).toEqual({
      slot: 'local-3',
      directoryService: { socket: '/state/storage.sock' },
    })
    expect(made.get('session-access')?.config).toEqual({})
  })

  test('a worker that was given no slot keeps no units itself and names no owner', () => {
    const made = byId(rowsOfRole('worker', tree(), '/state', undefined))
    expect(made.get('storage')?.config).toEqual({
      socket: '/state/storage.sock',
      holder: 'worker-1',
    })
    expect(made.get('server-entry')?.config).toEqual({
      listenPort: 7,
      listenPath: '/state/worker-1.sock',
    })
    expect(made.get('session-storage')?.config).toEqual({
      slot: 'local',
      keep: 1,
      directoryService: { socket: '/state/storage.sock' },
    })
  })

  test('leaves a stand-in for the session storage as it is, and gives the daemon only its own rows', () => {
    const stood = tree().map(row =>
      row.id === 'session-storage' ? { ...row, plugin: 'stubPlugin' } : row,
    ) as unknown as PluginRow[]
    expect(byId(rowsOfRole('worker', stood, '/state', 1)).get('session-storage')).toEqual(stood[1])
    expect(rowsOfRole('daemon', tree(), '/state', undefined)).toEqual([tree()[4]])
  })

  test('names a worker after its slot, counted from one', () => {
    expect([unitOwnerOf(0), unitOwnerOf(3)]).toEqual(['worker-1', 'worker-4'])
  })
})
