import { RECEPTION_BUFFER_BYTES } from '@omne-harness/agent-host-local'
import { MODEL_INPUT_LIMITS } from '@omne-harness/model-contract/provider'
import { CALL_READ_MAX_OUTPUT_BYTES } from '@omne-harness/model-storage-sql'
import { DEFAULT_CONTENT_CHUNK_BYTES } from '@omne-harness/session-adapters/cordis'
import { COMMAND_CALL_MAX_BYTES } from '@omne-harness/tool-contract'
import { ARGUMENTS_CHUNK_BYTES, READ_OUTPUT_BYTES } from '@omne-harness/tool-storage-sql'
import { ConfigError } from './config-schema.ts'
import { DISTRIBUTION_SESSION_READ_OUTPUT_LIMIT_BYTES } from './rows/storage/catalog.ts'
import type { PluginRow } from './types.ts'

export const DELIVERY_SKELETON_BYTES = 65_536
export const COMMAND_SKELETON_BYTES = 65_536
/** The creation of the session that takes a work over is no larger, or the work is not handed on. */
export const SUCCESSOR_CREATION_BYTES = 1_048_576 - COMMAND_SKELETON_BYTES

export const REPLY_CAPACITY_BYTES = Math.min(
  MODEL_INPUT_LIMITS.maxStringLength,
  RECEPTION_BUFFER_BYTES - DELIVERY_SKELETON_BYTES,
  COMMAND_CALL_MAX_BYTES,
)

type Bound = readonly [what: string, bytes: number]

function numberAt(row: PluginRow | undefined, key: string): number | undefined {
  const config: unknown = row?.config
  if (typeof config !== 'object' || config === null) return undefined
  const value: unknown = Reflect.get(config, key)
  return typeof value === 'number' ? value : undefined
}

function atLeast(key: string, given: number | undefined, needs: readonly Bound[]): void {
  if (given === undefined) return
  for (const [what, bytes] of needs)
    if (given < bytes)
      throw new ConfigError(
        'invalid-config',
        `storage.${key} (${String(given)}) must be at least ${String(bytes)}: ${what}`,
      )
}

export function checkReplyLimits(rows: readonly PluginRow[]): void {
  const storage = rows.find(row => row.id === 'storage' && row.plugin === 'storageRow')
  const records = rows.find(row => row.id === 'model-records' && row.plugin === 'modelRecordsRow')
  const modelChunk = numberAt(records, 'requestChunkBytes')
  const chunks: Bound[] = [
    ['one command carries a body chunk of a session and its skeleton', DEFAULT_CONTENT_CHUNK_BYTES],
    [
      'one command carries a chunk of tool arguments and its skeleton',
      Math.ceil(ARGUMENTS_CHUNK_BYTES / 3) * 4,
    ],
    ['one command creates the session that takes a work over', SUCCESSOR_CREATION_BYTES],
    ...(modelChunk === undefined
      ? []
      : [
          [
            `one command carries model-records.requestChunkBytes (${String(modelChunk)}) and its skeleton`,
            modelChunk,
          ] as const,
        ]),
  ]
  atLeast(
    'maxCommandBytes',
    numberAt(storage, 'maxCommandBytes'),
    chunks.map(([what, bytes]) => [what, COMMAND_SKELETON_BYTES + bytes]),
  )
  atLeast('maxReadResultBytes', numberAt(storage, 'maxReadResultBytes'), [
    ['one read of a model call answers that much', CALL_READ_MAX_OUTPUT_BYTES],
    ['one read of the tool ledger answers that much', READ_OUTPUT_BYTES],
    ['one read of a session answers that much', DISTRIBUTION_SESSION_READ_OUTPUT_LIMIT_BYTES],
  ])
}
