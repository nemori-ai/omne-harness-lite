import type { AgentExecutionId, AgentOperationId } from '@omne-harness/agent-contract'
import { type TenantId } from '@omne-harness/legal-identity'
import {
  type SessionCommand,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { type SessionCheck } from '@omne-harness/session-storage-sql/participants'
import { emptySessionView, type SessionJournalView } from '../journal/index.ts'
import { createJournal } from '../testing/journal.ts'
import { type CommonRoot, type JournalCell } from '../testing/root.ts'
import { ContentRefs } from './content-refs.ts'
import { type FullViews } from './item-read.ts'
import { ClosedKeep } from './closed-keep.ts'
import { HeldBlocks } from './held-blocks.ts'
import { newTurns, type Turns } from './event-stream.ts'
import { SharedMap } from '../journal/shared-map.ts'

export type Scratch = {
  checks: SessionCheck[]
  commands: SessionCommand[]
  snapshot: WorkSnapshot | null
}

export type Copy<P> = Readonly<{
  cell: JournalCell<P>
  core: ReturnType<typeof createJournal<P>>
}>

export type Held = {
  readonly execution: AgentExecutionId
  readonly operation: AgentOperationId
  readonly key: string
  readonly storageOperation: string
  readonly attempt: number
  standing: 'unknown' | 'excluded'
}

export type Book<P> = {
  readonly key: string
  readonly tenant: TenantId
  readonly tenantText: string
  readonly session: SessionId
  view: SessionJournalView
  blobs: HeldBlocks
  readonly parsed: SharedMap<string, unknown>
  copy: Copy<P> | null
  published: number | null
  readonly loaded: Set<string>
  readonly settled: Set<string>
  scratch: Scratch | null
  queue: Promise<void>
  users: number
  readonly held: Map<string, Held>
  // How many open items name each block of blobs and parsed: a block no open item names leaves both.
  readonly refs: ContentRefs
  readonly fetched: Map<string, unknown>
  readonly lentBlocks: Map<string, string>
  readonly kept: ClosedKeep
  readonly full: FullViews
  origins: CommonRoot['agent']['callOrigins']
  readonly turns: Turns
}

export function newBook<P>(
  at: Pick<Book<P>, 'key' | 'tenant' | 'tenantText' | 'session'>,
): Book<P> {
  return {
    ...at,
    view: emptySessionView(),
    blobs: new HeldBlocks(),
    parsed: new SharedMap(),
    copy: null,
    published: null,
    loaded: new Set(),
    settled: new Set(),
    scratch: null,
    queue: Promise.resolve(),
    users: 0,
    held: new Map(),
    refs: new ContentRefs(),
    fetched: new Map(),
    lentBlocks: new Map(),
    kept: new ClosedKeep(),
    origins: new SharedMap(),
    full: new Map(),
    turns: newTurns(),
  }
}
