import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { RECEPTION_BUFFER_BYTES } from '@omne-harness/agent-host-local'
import { MODEL_INPUT_LIMITS } from '@omne-harness/model-contract/provider'
import { CALL_READ_MAX_OUTPUT_BYTES } from '@omne-harness/model-storage-sql'
import { DEFAULT_CONTENT_CHUNK_BYTES } from '@omne-harness/session-adapters/cordis'
import { COMMAND_CALL_MAX_BYTES } from '@omne-harness/tool-contract'
import { ARGUMENTS_CHUNK_BYTES, READ_OUTPUT_BYTES } from '@omne-harness/tool-storage-sql'
import { ConfigError } from '../src/config-schema.ts'
import { resolveLocations } from '../src/local/locations.ts'
import { localOperatorLayer } from '../src/local/operator-defaults.ts'
import {
  COMMAND_SKELETON_BYTES,
  DELIVERY_SKELETON_BYTES,
  REPLY_CAPACITY_BYTES,
  SUCCESSOR_CREATION_BYTES,
  checkReplyLimits,
} from '../src/reply-limits.ts'
import { DISTRIBUTION_SESSION_READ_OUTPUT_LIMIT_BYTES } from '../src/rows/storage/catalog.ts'
import type { PluginRow, RowId } from '../src/types.ts'

function tree(
  storage: Readonly<{ maxCommandBytes: unknown; maxReadResultBytes: unknown }>,
  requestChunkBytes: unknown = 262_144,
): PluginRow[] {
  return [
    { id: 'storage' as RowId, plugin: 'storageRow', config: storage, source: 'operator' },
    {
      id: 'model-records' as RowId,
      plugin: 'modelRecordsRow',
      config: { requestChunkBytes },
      source: 'operator',
    },
  ]
}

const ROOMY = { maxCommandBytes: 1_048_576, maxReadResultBytes: 20_971_520 }

describe('what one model reply meets on its way is of one origin', () => {
  it('takes the least in-memory bound on the way as the reply capacity', () => {
    expect(REPLY_CAPACITY_BYTES).toBe(
      Math.min(
        MODEL_INPUT_LIMITS.maxStringLength,
        RECEPTION_BUFFER_BYTES - DELIVERY_SKELETON_BYTES,
        COMMAND_CALL_MAX_BYTES,
      ),
    )
    expect(REPLY_CAPACITY_BYTES).toBe(4_194_304)
  })

  it('accepts a storage row whose command holds a body chunk and whose read holds a page', () => {
    expect(() => checkReplyLimits(tree(ROOMY))).not.toThrow()
  })

  it('refuses a command bound below the body chunk of the Model and its skeleton, naming both numbers and why', () => {
    const chunk = SUCCESSOR_CREATION_BYTES + 4096
    const need = COMMAND_SKELETON_BYTES + chunk
    expect(() => checkReplyLimits(tree({ ...ROOMY, maxCommandBytes: need }, chunk))).not.toThrow()
    const refused = () => checkReplyLimits(tree({ ...ROOMY, maxCommandBytes: need - 1 }, chunk))
    expect(refused).toThrow(ConfigError)
    expect(refused).toThrow(
      `storage.maxCommandBytes (${String(need - 1)}) must be at least ${String(need)}: one command carries model-records.requestChunkBytes (${String(chunk)}) and its skeleton`,
    )
    expect(() =>
      checkReplyLimits(
        tree({ ...ROOMY, maxCommandBytes: need - 1 }, chunk).filter(row => row.id === 'storage'),
      ),
    ).not.toThrow()
  })

  it('refuses a command bound below the body chunk of a session, as an invalid configuration', () => {
    const need = COMMAND_SKELETON_BYTES + DEFAULT_CONTENT_CHUNK_BYTES
    let thrown: unknown
    try {
      checkReplyLimits(tree({ ...ROOMY, maxCommandBytes: need - 1 }, 1024))
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(ConfigError)
    expect(thrown).toMatchObject({
      code: 'invalid-config',
      message: expect.stringContaining(
        'one command carries a body chunk of a session and its skeleton',
      ),
    })
  })

  it('counts the chunks of the session and of the tool ledger, and the creation of the session that takes a work over, as well as the one the operator gives', () => {
    const session = COMMAND_SKELETON_BYTES + DEFAULT_CONTENT_CHUNK_BYTES
    const ledger = COMMAND_SKELETON_BYTES + Math.ceil(ARGUMENTS_CHUNK_BYTES / 3) * 4
    const need = Math.max(session, ledger, COMMAND_SKELETON_BYTES + SUCCESSOR_CREATION_BYTES)
    expect(() => checkReplyLimits(tree({ ...ROOMY, maxCommandBytes: need }, 1024))).not.toThrow()
    expect(() => checkReplyLimits(tree({ ...ROOMY, maxCommandBytes: need - 1 }, 1024))).toThrow(
      ConfigError,
    )
  })

  it('refuses a read bound below what one read of a domain answers', () => {
    const need = Math.max(
      CALL_READ_MAX_OUTPUT_BYTES,
      READ_OUTPUT_BYTES,
      DISTRIBUTION_SESSION_READ_OUTPUT_LIMIT_BYTES,
    )
    expect(() => checkReplyLimits(tree({ ...ROOMY, maxReadResultBytes: need }))).not.toThrow()
    const refused = () => checkReplyLimits(tree({ ...ROOMY, maxReadResultBytes: need - 1 }))
    expect(refused).toThrow(ConfigError)
    expect(refused).toThrow(
      `storage.maxReadResultBytes (${String(need - 1)}) must be at least ${String(need)}: one read of`,
    )
  })

  it('judges nothing when the storage row is another plugin or absent', () => {
    expect(() => checkReplyLimits([])).not.toThrow()
    const other = tree({ maxCommandBytes: 1, maxReadResultBytes: 1 }).map(row =>
      row.id === 'storage' ? { ...row, plugin: 'otherRow' } : row,
    )
    expect(() => checkReplyLimits(other)).not.toThrow()
    const elsewhere = tree({ maxCommandBytes: 1, maxReadResultBytes: 1 }).map(row =>
      row.id === 'storage' ? { ...row, id: 'archive' as RowId } : row,
    )
    expect(() => checkReplyLimits(elsewhere)).not.toThrow()
  })

  it('accepts the operator layer this release ships', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'omne-reply-limits-')))
    try {
      const located = resolveLocations({
        platform: 'linux',
        env: { OMNE_SERVER_HOME: base },
        home: base,
      })
      if (located.kind !== 'located') throw new Error('reply limits locations')
      const distribution = JSON.parse(
        readFileSync(
          fileURLToPath(new URL('../config/serve.distribution.json', import.meta.url)),
          'utf8',
        ),
      ) as { rows: { id: string; config?: Record<string, unknown> }[] }
      const layer = localOperatorLayer({
        distribution,
        locations: located.locations,
        platform: 'linux',
        shutdownDeadlineMs: 10_000,
        settings: {
          version: 1,
          port: 8965,
          workspace: base,
          shell: '/bin/bash',
          shellEnvironment: {},
        },
      })
      const configOf = (id: string) => layer.ops.find(op => op.id === id)?.config
      const storage = configOf('storage') as { maxCommandBytes: number; maxReadResultBytes: number }
      const records = configOf('model-records') as { requestChunkBytes: number }
      expect(storage.maxCommandBytes).toBeGreaterThan(0)
      expect(records.requestChunkBytes).toBeGreaterThan(0)
      expect(() => checkReplyLimits(tree(storage, records.requestChunkBytes))).not.toThrow()
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
