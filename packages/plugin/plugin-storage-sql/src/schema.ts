export const PARTICIPANT = 'plugin.store'
export const PROTOCOL = 'plugin-store/1'
export const HANDLER = 'plugin.store.read'
export const MIGRATION = { owner: PARTICIPANT, id: 'plugin-1' }
export const TABLES = ['plugin_entries', 'plugin_chunks']

/** Bytes are kept in pieces of this size; one command of a write carries at most two of them. */
export const CHUNK_BYTES = 256 * 1024
export const CHUNKS_PER_COMMAND = 2

export const SCRIPTS = ['put', 'write', 'remove', 'clear'] as const
export type ScriptName = (typeof SCRIPTS)[number]

export const READS = ['get', 'tail', 'range', 'list', 'describe'] as const
export type ReadName = (typeof READS)[number]

/** What a write expects to find when it makes its bytes visible: nothing to expect, no key, or these bytes. */
export type Expected =
  | Readonly<{ kind: 'any' }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'bytes'; generation: string; bytes: number }>

export type Chunk = Readonly<{ seq: number; data: string }>
