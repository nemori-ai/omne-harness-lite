import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import {
  clearPlugin,
  loadEntry,
  meets,
  piecesComplete,
  putChunks,
  removeEntry,
  saveData,
  settleBytes,
  type SqlPort,
} from './rows.ts'
import {
  PARTICIPANT,
  PROTOCOL,
  SCRIPTS,
  type Chunk,
  type Expected,
  type ScriptName,
} from './schema.ts'

type Keyed = Readonly<{ plugin: string; key: string }>
type Settle = Readonly<{ bytes: number; updated: number; expected: Expected }>
type Write = Keyed &
  Readonly<{ generation: string; chunks: readonly Chunk[]; settle: Settle | null }>

/** The commands come from this member's own store, so their shape is not parsed again here. */
const RUN: Record<ScriptName, (port: SqlPort, command: never) => unknown> = {
  put(port, input: Keyed & Readonly<{ value: string; updated: number }>) {
    saveData(port, input.plugin, input.key, input.value, input.updated)
    return { ok: 'put' }
  },
  // Pieces land where no read sees them; the settling command makes the whole write visible at once.
  write(port, input: Write) {
    const { plugin, key, generation, settle } = input
    if (settle !== null && !meets(loadEntry(port, plugin, key), settle.expected))
      return { failure: 'changed' }
    putChunks(port, plugin, key, generation, input.chunks)
    if (settle === null) return { ok: 'written' }
    if (!piecesComplete(port, plugin, key, generation, settle.bytes))
      return { failure: 'incomplete' }
    settleBytes(port, plugin, key, generation, settle.bytes, settle.updated)
    return { ok: 'written' }
  },
  remove(port, input: Keyed) {
    return { ok: removeEntry(port, input.plugin, input.key) }
  },
  clear(port, input: Readonly<{ plugin: string }>) {
    return { ok: clearPlugin(port, input.plugin) }
  },
}

export default {
  participant: PARTICIPANT,
  protocol: PROTOCOL,
  execute(facts, port) {
    const script = facts['script'] as ScriptName
    if (!SCRIPTS.includes(script)) return { kind: 'failed', diagnostic: 'unknown_plugin_script' }
    return {
      kind: 'participated',
      response: RUN[script](port, facts['command'] as never) as JsonValue,
    }
  },
} satisfies ParticipantModule
