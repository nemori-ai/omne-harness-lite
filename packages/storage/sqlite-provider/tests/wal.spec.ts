import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { advance, tick } from './gate.ts'
import {
  buildReadMaterials,
  closeProviders,
  commitOf,
  readRequest,
  readyProvider,
  summary,
} from './read-support.ts'
import { WalMaintainer } from '../src/worker/wal.ts'
import type { WalState } from '../src/worker/protocol.ts'
import { DOMAIN, identity, kindOf, makeWorkspace, type Built, type Workspace } from './support.ts'

const THRESHOLDS = {
  checkpointIntervalMs: 20,
  checkpointWalBytes: 8000,
  walReadPauseBytes: 30000,
  walWriteStopBytes: 60000,
}

describe('WalMaintainer', () => {
  let dir: string
  let writer: DatabaseSync
  let reader: DatabaseSync | null
  let clock: number
  const emitted: WalState[] = []
  let active: WalMaintainer | null = null

  const maintainer = (): WalMaintainer => {
    active = new WalMaintainer(
      { file: join(dir, 'm.sqlite'), lockWaitMs: 5000, ...THRESHOLDS },
      () => writer,
      state => emitted.push(state),
      () => clock,
    )
    return active
  }

  const grow = (rows: number): void => {
    for (let index = 0; index < rows; index += 1)
      writer.prepare('insert into t(v) values (?)').run('x'.repeat(3000))
    active?.noteCommit()
  }

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), 'sqlite-wal-')))
    writer = new DatabaseSync(join(dir, 'm.sqlite'), { timeout: 5000 })
    writer.exec('pragma journal_mode=WAL; pragma synchronous=FULL; pragma wal_autocheckpoint=0')
    writer.exec('create table t(id integer primary key, v text)')
    writer.prepare('insert into t(v) values (?)').run('seed')
    writer.exec('pragma wal_checkpoint(TRUNCATE)')
    reader = null
    clock = 1_000_000
    emitted.length = 0
    active = null
  })

  afterEach(async () => {
    reader?.close()
    writer.close()
    await rm(dir, { recursive: true, force: true })
  })

  const holdReader = (): void => {
    reader = new DatabaseSync(join(dir, 'm.sqlite'), { readOnly: true, timeout: 5000 })
    reader.exec('begin')
    reader.prepare('select count(*) from t').get()
  }

  it('runs a PASSIVE checkpoint when the interval passed or the WAL is over checkpointWalBytes, and not before', () => {
    const wal = maintainer()
    expect(wal.tick()).toEqual({ ran: null })
    clock += THRESHOLDS.checkpointIntervalMs
    expect(wal.tick()).toEqual({ ran: null })
    wal.noteCommit()
    expect(wal.tick()).toEqual({ ran: 'PASSIVE' })
    expect(wal.tick()).toEqual({ ran: null })
    wal.noteCommit()
    expect(wal.tick()).toEqual({ ran: null })
    clock += THRESHOLDS.checkpointIntervalMs
    expect(wal.tick()).toEqual({ ran: 'PASSIVE' })
    expect(wal.tick()).toEqual({ ran: null })
    grow(8)
    expect(wal.tick()).toEqual({ ran: 'PASSIVE' })
  })

  it('goes read-paused, then write-stopped, and back to normal once the reader is gone', () => {
    const wal = maintainer()
    holdReader()
    grow(24)
    for (let turn = 0; turn < 8; turn += 1) {
      clock += THRESHOLDS.checkpointIntervalMs
      wal.tick()
    }
    expect(emitted).toEqual(['read-paused', 'write-stopped'])
    expect(wal.state).toBe('write-stopped')
    reader?.exec('rollback')
    clock += THRESHOLDS.checkpointIntervalMs
    expect(wal.tick()).toEqual({ ran: 'TRUNCATE' })
    expect(emitted).toEqual(['read-paused', 'write-stopped', 'normal'])
  })

  it('does not go read-paused for a large WAL that the checkpoint keeps shrinking', () => {
    const wal = maintainer()
    grow(24)
    let ran = 0
    for (let turn = 0; turn < 6; turn += 1) {
      clock += THRESHOLDS.checkpointIntervalMs
      if (wal.tick().ran !== null) ran += 1
      grow(2)
    }
    expect(ran).toBe(6)
    expect(wal.state).toBe('normal')
    expect(emitted).toEqual([])
  })

  it('keeps synchronous FULL and journal_mode WAL in every state', () => {
    const wal = maintainer()
    holdReader()
    grow(24)
    let ran = 0
    for (let turn = 0; turn < 8; turn += 1) {
      clock += THRESHOLDS.checkpointIntervalMs
      if (wal.tick().ran !== null) ran += 1
      const sync = writer.prepare('pragma synchronous').get() as { synchronous: number }
      const mode = writer.prepare('pragma journal_mode').get() as { journal_mode: string }
      expect(sync.synchronous).toBe(2)
      expect(mode.journal_mode).toBe('wal')
    }
    expect(ran).toBeGreaterThan(0)
  })
})

describe('write-stopped through the provider', () => {
  // The write Worker runs its checkpoints on a real interval of its own thread.
  const CHECKPOINT_INTERVAL_MS = 20
  let workspace: Workspace
  let built: Built

  beforeEach(async () => {
    workspace = await makeWorkspace()
    built = await buildReadMaterials(workspace)
  })

  afterEach(async () => {
    await closeProviders()
    await workspace.remove()
  })

  it('refuses commit with domain_unavailable, still answers query, holds reads, and recovers', async () => {
    const { storage } = await readyProvider(workspace, built, {
      checkpointIntervalMs: CHECKPOINT_INTERVAL_MS,
      checkpointWalBytes: 6000,
      journalSizeLimitBytes: 6000,
      walReadPauseBytes: 24000,
      walWriteStopBytes: 48000,
      readQueueTimeoutMs: 200,
    })
    expect(summary(await storage.read(readRequest('page')))).toBe('read')
    const file = join(
      workspace.storageRoot,
      'domains',
      `${Buffer.from(DOMAIN).toString('hex')}.sqlite`,
    )
    const reader = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    reader.exec('begin')
    reader.prepare('select count(*) from t_ledger').get()
    try {
      for (let index = 0; ; index += 1) {
        const result = await storage.commit(commitOf(built, `k${String(index)}`))
        if (kindOf(result) === 'rejected_before_accept/domain_unavailable') break
        expect(kindOf(result)).toBe('committed')
        await tick(CHECKPOINT_INTERVAL_MS)
      }
      expect(kindOf(await storage.query(identity({ operationKey: 'k0' })))).toBe('committed')
      const held = storage.read(readRequest('page'))
      advance(200)
      expect(summary(await held)).toBe('unavailable/queue_timeout')
    } finally {
      reader.exec('rollback')
      reader.close()
    }
    for (let index = 0; ; index += 1) {
      const result = await storage.commit(commitOf(built, `again-${String(index)}`))
      if (kindOf(result) === 'committed') break
      await tick(CHECKPOINT_INTERVAL_MS)
    }
    expect(summary(await storage.read(readRequest('page')))).toBe('read')
  })
})
