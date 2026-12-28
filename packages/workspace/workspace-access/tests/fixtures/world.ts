import { tenantCodec } from '@omne-harness/legal-identity'
import type {
  AccessContribution,
  AnswerOf,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import {
  createCatalog,
  createFileChanges,
  createFileNews,
  createFiles,
  createFileWrites,
  createGovernance,
  createInstances,
  createManagementTypes,
} from '@omne-harness/workspace'
import { createWorkspaceContribution, type WorkspaceFaces } from '@omne-harness/workspace-access'
import type {
  ContentsAnswer,
  ContentsWritten,
  ConventionsHere,
  DeclareAnswer,
  DeclareFate,
  FileMerge,
  NotReached,
  WorkspaceContents,
} from '@omne-harness/workspace-contract'
import { workspaceProtocol, type WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import {
  createMemoryStore,
  fakeAuthority,
  fakeMinting,
  fakeWorld,
} from '@omne-harness/workspace/testing'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}

const tenantText = (account: string) =>
  JSON.stringify({ organization: 'org_00000000000000000000000000', account })
export const tenantOf = (text: string) => {
  const parsed = tenantCodec.parse(text)
  if (!parsed.ok) throw new Error('fixture tenant')
  return parsed.value
}
export const TENANT = tenantText('acc_00000000000000000000000000')
export const OTHER = tenantText('acc_00000000000000000000000001')

export type Operations = WorkspaceProtocol['operations']
export type Name = keyof Operations
type Handlers = AccessContribution<WorkspaceProtocol>['operations']
export const NAMES = Object.keys(workspaceProtocol.operations) as Name[]

function tree(value: unknown) {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('sample is not JSON')
  return read.value
}

/** Reads a wire sample by the codec of the operation, as the entry does before it calls a handler. */
function bodyOf(name: Name, sample: unknown) {
  const read = workspaceProtocol.operations[name].body.read(tree(sample), limits)
  if (!read.ok) throw new Error(`${name} sample did not read`)
  return read.value as never
}

/** Writes an answer by the codec of its outcome: an answer the protocol cannot carry fails here. */
function wire<K extends Name>(name: K, answer: AnswerOf<Operations[K]>) {
  if (!('body' in answer)) return { outcome: answer.outcome }
  const codec = (workspaceProtocol.operations[name].outcomes as Record<string, unknown>)[
    answer.outcome
  ] as { write(value: unknown, limits: JsonLimits): { ok: boolean; value?: never } }
  const written = codec.write(answer.body, limits)
  if (!written.ok || written.value === undefined) throw new Error(`${answer.outcome} did not write`)
  return { outcome: answer.outcome, body: JSON.parse(writeJsonText(written.value)) as unknown }
}

type LoginAnswer = 'acting' | 'denied' | 'basis-unavailable' | 'throws'

type Reads = Readonly<Record<Exclude<keyof WorkspaceContents, 'write'>, ContentsAnswer<never>>>

/** The handlers over the real domain on a memory store, with a fake world of addresses behind it. */
export function world() {
  const things = fakeWorld()
  const store = createMemoryStore()
  const authority = fakeAuthority()
  const types = createManagementTypes()
  types.contribute(things.type('plain'))
  const deps = { authority, store, types, minting: fakeMinting(), node: 'node-1' }
  const instances = createInstances(deps)
  const news = createFileNews((instance, after) =>
    store.changes({ instance, after: after ?? Number.MAX_SAFE_INTEGER, limit: 10, atMs: 0 }),
  )
  const nothing = async () => ({ kind: 'absent' }) as const
  const recording = createFileChanges({
    instances,
    store,
    contents: { stat: nothing, read: nothing },
    news,
    now: () => 0,
    keepMs: async () => 1,
    after: () => () => undefined,
    diagnose: () => undefined,
  })
  const read: { answers: Partial<Reads>; asked: unknown[][] } = { answers: {}, asked: [] }
  const reading =
    (name: keyof Reads) =>
    async (...asked: unknown[]) => {
      read.asked.push([name, ...asked])
      return read.answers[name] ?? ({ kind: 'absent' } as const)
    }
  const contents: WorkspaceContents = {
    list: reading('list'),
    look: reading('look'),
    seek: reading('seek'),
    stat: nothing,
    read: reading('read'),
    find: reading('find'),
    readOverwritten: reading('readOverwritten'),
    overwrittenSince: nothing,
    spelled: nothing,
    async write(...asked) {
      read.asked.push(['write', ...asked])
      return edits.written
    },
  }
  const edits: { written: ContentsWritten; merged: FileMerge } = {
    written: { kind: 'written', version: null, overwritten: null, leftover: null },
    merged: { kind: 'not-lines' },
  }
  const clock = { now: 0 }
  const writes = createFileWrites({
    instances,
    contents,
    copies: { mergeFile: async () => edits.merged },
    news,
    changes: recording,
    diagnose: () => undefined,
    now: () => clock.now,
    parts: { heldBytes: 4, keepMs: 1_000, after: () => () => undefined },
  })
  clock.now = 10
  const said: {
    asked: unknown[][]
    read: ConventionsHere | NotReached
    declared: DeclareAnswer
    fate: DeclareFate
    isDown: boolean
  } = {
    asked: [],
    read: { kind: 'read', declared: { kind: 'read', directories: [], total: 0 }, proposed: [] },
    declared: { kind: 'declared', changed: true, aside: [] },
    fate: { kind: 'declared', aside: [] },
    isDown: false,
  }
  const saying =
    <K extends 'read' | 'declared' | 'fate'>(name: K) =>
    async (...asked: unknown[]) => {
      said.asked.push([name, ...asked])
      if (said.isDown) throw new Error('down')
      return said[name]
    }
  const real: WorkspaceFaces = {
    governance: createGovernance(deps),
    instances,
    catalog: createCatalog(deps),
    files: createFiles({ instances, contents, writes }),
    record: recording,
    conventions: {
      read: saying('read'),
      of: async () => ({ kind: 'not-permitted' }),
      declare: saying('declared'),
      fate: saying('fate'),
    },
    copies: null,
  }
  const state = {
    login: 'acting' as LoginAnswer,
    faces: real as WorkspaceFaces | undefined,
    logins: [] as string[],
    listens: true,
  }
  const principal = { principal: 'issued' } as unknown as Principal
  const contribution = createWorkspaceContribution({
    principals: {
      async actingFor(_login, tenant) {
        state.logins.push(tenant)
        if (state.login === 'throws') throw new Error('identity is down')
        return state.login === 'acting' ? { ok: principal } : { refused: state.login }
      },
    },
    faces: () => state.faces,
    changes: {
      subscribe: ({ instance }, listener) =>
        state.listens ? news.subscribe(instance, listener) : undefined,
    },
    copyChanges: () => undefined,
  })
  const context = {
    principal: {} as LoginIdentity,
    messageId: 'm-1',
    signal: new AbortController().signal,
  }

  async function call<K extends Name>(name: K, sample: Record<string, unknown>, tenant = TENANT) {
    const handler = contribution.operations[name] as Handlers[K]
    const answer = await handler(context as never, bodyOf(name, { tenant, ...sample }))
    return wire(name, answer as AnswerOf<Operations[K]>)
  }

  return {
    things,
    types,
    store,
    authority,
    state,
    real,
    instances,
    principal,
    contribution,
    news,
    recording,
    read,
    edits,
    said,
    call,
  }
}
