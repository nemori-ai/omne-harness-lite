import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, fakePorts, kindsOf, type MemoryStore } from '@omne-harness/drb/testing'
import {
  DRB_KIND,
  markReadonly,
  readsOnly,
  type Actor,
  type AttachOperation,
  type Consumers,
  type Drb,
  type DrbId,
  type DrbServices,
  type HeldMark,
  type Instant,
  type NamedChange,
  type Outcome,
  type ResourceKind,
  type ResourceRef,
  type Seen,
  type Selected,
  type Selecting,
} from '@omne-harness/drb-contract'
import { segmentsBelow, withinScope } from '@omne-harness/execution-environment-contract'
import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import { decodeScopeRef, type ScopeRef } from '@omne-harness/runtime-context-contract'
import {
  createStepDirectory,
  heldNow,
  workingDirectoryCommand,
  type StepDirectoryInput,
  type StepDirectoryPorts,
} from '@omne-harness/session-adapters/cordis'
import type { WorkingDirectory } from '@omne-harness/session-adapters'
import {
  selectedResource,
  type DeclarationChange,
  type FreedMark,
} from '@omne-harness/session-contract'
import { evidence, memoryAccess } from '@omne-harness/session-contract/testing'
import { drbDirectoryTargetsOf, drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { heldBy } from '../../../src/rows/drb-session/held.ts'
import { blockRegistration } from './block-registration.ts'

export type Session = 'p' | 'c'
export const SESSIONS = ['p', 'c'] as const
export type Dir = 'w' | 'r' | 's' | 'z' | 'copy'
/** `w` holds everything here, `r` is in it, `s` in `r`. `z` is a place of its own that may be turned into a link to `s`. `copy` is one of `r`, which it keeps from being written. */
const WHERE: Readonly<Record<Dir, string>> = {
  w: '/w',
  r: '/w/r',
  s: '/w/r/s',
  z: '/z',
  copy: '/copy',
}
const DIRS = Object.keys(WHERE) as Dir[]
export const PATHS = ['/w', '/w/r', '/w/r/s', '/z', '/copy', '/else'] as const
export type Path = (typeof PATHS)[number]

export const ref = (dir: Dir, readonly = false): ResourceRef =>
  markReadonly({ kind: 'dir', identity: WHERE[dir] }, readonly)
export const drbRef = (drb: DrbId): ResourceRef => ({ kind: DRB_KIND, identity: drb })
const role = (dir: string) => ({ name: dir, purpose: '' })
const ACCESS = memoryAccess('readonly-world')
const ASKER = { tenant: drbTenantOf(ACCESS.tenant)!, principal: ACCESS.principal }
const PERSON: Actor = { kind: 'person', principal: 'p1' }
const SYSTEM: Actor = { kind: 'system', component: 'session' }
const agentOf = (consumer: Session): Actor => ({ kind: 'agent', principal: 'p1', consumer })

const workspaceIds = DIRS.map((_dir, at) => {
  const parsed = workspaceCodec.parse(`wsp_${String(at + 1).padStart(26, '0')}`)
  if (!parsed.ok) throw new Error('no workspace')
  return parsed.value
})
const workspaceOf = (dir: Dir): WorkspaceId => workspaceIds[DIRS.indexOf(dir)]!
const dirOf = (path: string): Dir => DIRS.find(dir => WHERE[dir] === path)!

const SCOPE: ScopeRef = (() => {
  const scope = decodeScopeRef({ ref: 'readonly-world' })
  if ('failure' in scope) throw new Error('no scope')
  return scope.ok
})()

type Snapshot = StepDirectoryInput<unknown>['snapshot']
type Change = Extract<DeclarationChange, { kind: 'workspace' }>
type Log = {
  creation: Snapshot['creation']
  changes: Change[]
  records: NonNullable<Snapshot['contextRecords']>[number][]
  revision: number
  done: Set<string>
}

/** The commit an operation is stopped after: what it wrote stays, what it had still to do does not come. */
class Stopped extends Error {}

export type Looked = Readonly<{ seen: Seen; selected: Selected; marks: readonly string[] }>

/** Two sessions and the DRBs they work with, over what each keeps on disk and nothing else: `stopAfter` drops everything in memory in the middle of an operation. */
export function openWorld() {
  const store = createMemoryStore()
  const logs = new Map<Session, Log>()
  const facts = { linked: false, silent: new Set<string>() }
  let made = 0
  let minute = 0
  let asked = 0
  let left = Number.POSITIVE_INFINITY
  const committed = () => {
    left -= 1
    if (left <= 0) throw new Stopped()
  }
  const now = () =>
    new Date(Date.UTC(2026, 11, 26) + (minute += 1) * 60_000).toISOString() as Instant

  const kind: ResourceKind = {
    title: 'Directory',
    directory: true,
    reference: 'a directory by its path',
    resolve: async ({ identity }) => ({
      state: 'found',
      title: identity,
      describe: '',
      ...(identity === WHERE.copy ? { bars: true as const } : {}),
    }),
    availability: async () => ({ state: 'unavailable', reason: 'it is a link now' }),
    operations: async () => ({ state: 'unsupported', reason: 'not in this test' }),
    changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
    async contributes({ identity: at }) {
      if (facts.silent.has(at)) throw new Error('away')
      if (at === WHERE.z && facts.linked) return { roots: [], layer: [] }
      const except =
        at === WHERE.copy ? { except: { write: [{ root: WHERE.r, below: 'all' as const }] } } : {}
      const scope = { read: at, write: at, ...except }
      return { roots: [{ directory: at, name: dirOf(at), writable: true, scope }], layer: [] }
    },
    settle: async () => ({ state: 'done' }),
  }

  const logOf = (session: Session): Log => {
    const log = logs.get(session)
    if (log === undefined) throw new Error(`no session ${session}`)
    return log
  }
  const snapshotOf = (session: Session): Snapshot => {
    const { creation, changes, records, revision } = logOf(session)
    const revisions = { workspace: String(changes.length), declarations: '0' }
    return {
      creation,
      changes,
      contextRecords: records,
      revision,
      revisions,
    } as unknown as Snapshot
  }
  const selectedIn = (snapshot: Snapshot): Selected => {
    const at = selectedResource(snapshot)
    if (at.kind === 'none') return { kind: 'none', emptied: at.why === 'emptied' }
    if (at.kind === 'drb') return { kind: 'drb', drb: at.drb as DrbId }
    const dir = at.attachment.instance as Dir
    return { kind: 'resource', ref: ref(dir), name: dir }
  }
  const selectedBy = (session: Session) => selectedIn(snapshotOf(session))
  const same = (one: Selected, other: Selected) => JSON.stringify(one) === JSON.stringify(other)

  let services: DrbServices
  const targets = () => drbDirectoryTargetsOf(() => services)
  const ports: StepDirectoryPorts<unknown> = {
    defaultDirectory: '/else',
    targets: () => ({
      check: async ({ instance }) => {
        const directory = WHERE[instance as Dir]
        return { kind: 'attachable', directory, files: { read: directory, write: directory } }
      },
    }),
    drbTargets: targets,
    recover: async () => ({ kind: 'ready' }),
  }
  const step = () => createStepDirectory<unknown>(ports)
  const inputOf = (session: Session) => ({
    principal: ACCESS.principal,
    tenant: ACCESS.tenant,
    session: session as never,
    scope: SCOPE,
    snapshot: snapshotOf(session),
  })

  const placeFor = (to: Selecting) => {
    const none = { value: null, workspaceAttachment: null } as const
    if (to.kind === 'none') return none
    if (to.kind === 'emptied') return { ...none, emptied: true as const }
    if (to.kind === 'drb') return { ...none, drb: { drb: to.drb, basis: 'in-use' } }
    const dir = dirOf(to.ref.identity)
    return {
      value: workspaceOf(dir),
      workspaceAttachment: { instance: dir, basis: 'basis' } as never,
    }
  }
  async function change(
    session: Session,
    to: Selecting,
    by: Actor,
    more: Readonly<{ seen?: Selected; frees?: readonly FreedMark[] }> = {},
  ): Promise<'done' | 'changed'> {
    const log = logOf(session)
    if (more.seen !== undefined && !same(more.seen, selectedBy(session))) return 'changed'
    const { frees = [] } = more
    const declaration: Change = {
      kind: 'workspace',
      ...placeFor(to),
      attached: [],
      by: { who: by.kind === 'agent' ? 'agent' : 'person', session: 'this' },
      basis: evidence('basis'),
      ...(frees.length === 0 ? {} : { frees }),
    }
    const next = selectedIn({ ...snapshotOf(session), changes: [declaration] })
    if (frees.length > 0 || !same(next, selectedBy(session))) {
      log.changes.push(declaration)
      log.revision += 1
      committed()
    }
    const drb = to.kind === 'drb' ? to.drb : null
    await services.use.moved(ASKER, SYSTEM, session, drb)
    return 'done'
  }

  const doubles = fakePorts()
  const consumers: Consumers = {
    ...doubles.ports().consumers!,
    async using(_tenant, drbs) {
      const value = [...logs.keys()].flatMap(session => {
        const at = selectedBy(session)
        const isAmong = at.kind === 'drb' && (drbs === 'any' || drbs.includes(at.drb))
        return isAmong ? [{ ref: session, drb: at.drb, idleSince: null }] : []
      })
      return { kind: 'read', value }
    },
    selected: async (_tenant, consumer) => ({
      kind: 'read',
      value: selectedBy(consumer as Session),
    }),
    stands: async (_tenant, consumer) => ({
      kind: 'read',
      value: logs.has(consumer as Session)
        ? { kind: 'there', archived: false, selected: selectedBy(consumer as Session) }
        : { kind: 'absent' },
    }),
    selectable: async () => ({ kind: 'read', value: true }),
    lineOf: async (_tenant, consumer) => ({
      kind: 'read',
      value: { line: consumer, head: consumer },
    }),
    async held(_asker, consumer, over) {
      const session = consumer as Session
      const read = await heldNow(ports, inputOf(session))
      return read.kind === 'read'
        ? { kind: 'read', value: heldBy(read.value, over) }
        : { kind: 'unavailable', reason: read.diagnostic }
    },
    async select(_asker, by, consumer, to, request, seen, frees) {
      const session = consumer as Session
      const key = `${consumer}/${request}`
      if (logOf(session).done.has(key)) return { kind: 'done' }
      const more = {
        ...(seen === undefined ? {} : { seen }),
        ...(frees === undefined ? {} : { frees }),
      }
      logOf(session).done.add(key)
      const answer = await change(session, to, by, more)
      if (answer === 'changed') logOf(session).done.delete(key)
      return { kind: answer }
    },
  }

  /** Every write of the store is one commit. */
  const WRITES = ['create', 'adjust', 'sleep', 'close', 'attach', 'attachEnd'] as const
  const stopping = (): MemoryStore => {
    const written = Object.fromEntries(
      WRITES.map(name => [
        name,
        async (...input: readonly unknown[]) => {
          const answer = await (store[name] as (...all: readonly unknown[]) => Promise<unknown>)(
            ...input,
          )
          committed()
          return answer
        },
      ]),
    )
    return { ...store, ...written } as MemoryStore
  }
  const start = () => {
    services = createDrbServices({
      store: stopping(),
      kinds: kindsOf({ dir: kind }),
      ports: () => ({ ...doubles.ports(), consumers }),
      clock: { now },
      mint: () => `drb_${String((made += 1)).padStart(8, '0')}` as DrbId,
      kindTimeoutMs: 1000,
    })
  }
  start()

  /** Runs one operation, stopped after its nth commit when it makes as many; then nothing but what is on disk is there. */
  async function stopAfter<T>(commits: number, run: () => Promise<T>): Promise<T | null> {
    left = commits
    try {
      return await run()
    } catch (error) {
      if (!(error instanceof Stopped)) throw error
      start()
      return null
    } finally {
      left = Number.POSITIVE_INFINITY
    }
  }

  async function reachOf(session: Session): Promise<WorkingDirectory | string> {
    const result = await step().refresh(inputOf(session))
    if (result.kind === 'commit') return result.value
    if (result.kind === 'refreshed') return lastBlock(session)!
    return result.kind === 'unavailable' ? result.diagnostic : result.kind
  }
  const blocks = new Map<Session, WorkingDirectory>()
  const lastBlock = (session: Session) => blocks.get(session)

  const key = () => `ask ${String((asked += 1))}`
  const drbs = async (): Promise<ReadonlyMap<DrbId, Drb>> => {
    return new Map(store.stored(ASKER.tenant).map(drb => [drb.id, drb]))
  }
  const held = async (session: Session): Promise<readonly HeldMark[]> => {
    const read = await consumers.held(ASKER, session, [])
    if (read.kind !== 'read') throw new Error(read.reason)
    return read.value
  }

  /** What a client shows a person, and gives back with what they do. */
  const look = async (session: Session) => {
    const read = await services.attached.read(ASKER, session)
    if (read.kind !== 'done') throw new Error(JSON.stringify(read))
    const marks = (await held(session)).map(each => each.mark)
    return { seen: read.value.seen, selected: selectedBy(session), marks }
  }

  return {
    facts,
    drbs,
    look,
    selected: selectedBy,
    has: (session: Session) => logs.has(session),
    stopAfter,
    create(session: Session, at: Selecting, carried: readonly unknown[] = []) {
      const place = placeFor(at)
      const { value: workspace, ...rest } = place
      const creation = { workspace, ...rest, ...(carried.length === 0 ? {} : { carried }) }
      logs.set(session, {
        creation: creation as unknown as Snapshot['creation'],
        changes: [],
        records: [blockRegistration(SCOPE)],
        revision: 1,
        done: new Set(),
      })
      blocks.delete(session)
    },
    /** What a session gives one it starts, at this moment. */
    async carried(session: Session): Promise<readonly unknown[]> {
      const read = await heldNow(ports, inputOf(session))
      if (read.kind !== 'read') throw new Error(read.diagnostic)
      return read.value
    },
    async make(title: string, members: readonly ResourceRef[]): Promise<DrbId> {
      const given = await services.manage.create(ASKER, PERSON, {
        title,
        purpose: '',
        scope: '',
        members: members.map(each => ({ ref: each, role: role(each.identity) })),
        request: key(),
      })
      if (given.kind !== 'done') throw new Error(JSON.stringify(given))
      return given.value.drb.id
    },
    /** What a step that begins now may write, whether it is taken or not. */
    async written(session: Session): Promise<ReadonlySet<Path>> {
      const value = await reachOf(session)
      if (typeof value === 'string') throw new Error(value)
      if (value.state === 'unusable') return new Set()
      return new Set(PATHS.filter(path => withinScope(value.files, 'write', path, 'posix')))
    },
    block: reachOf,
    async step(session: Session) {
      const value = await reachOf(session)
      if (typeof value === 'string') throw new Error(value)
      const log = logOf(session)
      const { declaration } = workingDirectoryCommand({
        tenant: ACCESS.tenant,
        session: session as never,
        scope: SCOPE,
        step: String(log.revision),
        at: String(log.revision) as never,
        value,
      }).input
      log.records.push({ scope: SCOPE.ref, declaration })
      log.revision += 1
      blocks.set(session, value)
    },
    /** One operation on what a session has attached. A person takes along the marks seen before. */
    async change(
      session: Session,
      who: 'person' | 'agent',
      operation: AttachOperation,
      looked?: Looked,
    ): Promise<Outcome<unknown>> {
      const seen = looked?.seen ?? (await look(session)).seen
      return services.attached.change(
        ASKER,
        who === 'person' ? PERSON : agentOf(session),
        session,
        {
          operation,
          request: key(),
          seen,
          way: 'together',
          ...(looked === undefined ? {} : { frees: looked.marks }),
        },
      )
    },
    /** A person has it work elsewhere, or lets go of marks where it is, by the session alone. */
    async reselect(session: Session, to: Selecting, { selected, marks }: Looked) {
      const stays = to.kind === 'drb' && same(to, selectedBy(session))
      const attached = stays ? (await held(session)).filter(each => each.attached) : []
      const frees = marks
        .filter(mark => !attached.some(each => each.mark === mark))
        .map(mark => ({ mark, allows: null }))
      return change(session, to, PERSON, { seen: selected, frees })
    },
    use: (session: Session, drb: DrbId) =>
      services.use.use(ASKER, agentOf(session), session, drb, key()),
    leave: (session: Session) => services.use.leave(ASKER, agentOf(session), session, key()),
    async adjust(
      who: 'person' | Session,
      drb: DrbId,
      change: NamedChange,
    ): Promise<Outcome<unknown>> {
      const at = (await drbs()).get(drb)
      if (at === undefined) return { kind: 'basis-unavailable', reason: 'gone' }
      const by = who === 'person' ? PERSON : agentOf(who)
      return services.manage.adjust(ASKER, by, drb, at.definition.revision, change)
    },
    async remove(drb: DrbId): Promise<void> {
      const impact = await services.close.impact(ASKER, drb, 'delete')
      if (impact.kind === 'done')
        await services.close.delete(ASKER, SYSTEM, drb, impact.value.basis)
    },
    async settle(): Promise<void> {
      const pending = await services.outbox.pending(ASKER.tenant)
      if (pending.kind !== 'read') return
      for (const item of pending.value)
        if (item.kind === 'select') await services.outbox.settle(ASKER.tenant, item)
    },
  }
}
export type World = ReturnType<typeof openWorld>

export const holds = (outer: string, inner: string): boolean =>
  segmentsBelow(outer, inner, 'posix') !== undefined
export const whereOf = (at: ResourceRef): string => at.identity
export const isReading = readsOnly
export const roleOf = role
