import type { JsonValue, MigrationRef } from '@omne-harness/sql-contract'
import type { StatementDelta } from './statements.ts'

export type ReaderEnv = Readonly<{
  file: string
  domain: string
  lockWaitMs: number
  generation: number
  statementReadings: boolean
}>

export type HandlerSpec = Readonly<{
  handler: string
  moduleUrl: string
  codeDigest: string
  readTables: readonly string[]
  requiresMigrations: readonly MigrationRef[]
  maxOutputBytes: number
  maxRowsRead: number
}>

export type ReaderRequest =
  | Readonly<{ kind: 'open' }>
  | Readonly<{ kind: 'load'; handler: Pick<HandlerSpec, 'moduleUrl' | 'codeDigest'> }>
  | Readonly<{ kind: 'read'; handler: HandlerSpec; input: JsonValue }>
  | Readonly<{ kind: 'disconnect' }>
  | Readonly<{ kind: 'close' }>

export type ReaderMessage = Readonly<{
  generation: number
  seq: number
  token: string
  request: ReaderRequest
}>

export type ReaderReply =
  | Readonly<{ kind: 'ready'; scope: string }>
  | Readonly<{ kind: 'open_failed'; diagnostic: string }>
  | Readonly<{ kind: 'loaded' }>
  | Readonly<{ kind: 'read'; output: JsonValue; bytes: number }>
  | Readonly<{ kind: 'schema_unavailable' }>
  | Readonly<{ kind: 'read_limit' }>
  | Readonly<{ kind: 'read_failed'; diagnostic: string; fatal?: boolean }>
  | Readonly<{ kind: 'closed' }>

export type ReaderEnvelope = Readonly<{
  generation: number
  seq: number
  token: string
  reply: ReaderReply
  statements?: readonly StatementDelta[]
}>
