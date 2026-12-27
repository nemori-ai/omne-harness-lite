import { join, relative } from 'node:path'
import type {
  CopyPermissions,
  ForeseenGate,
  IsolatedCopies,
  LayAnswer,
} from '@omne-harness/dispatch'
import type {
  AttachedRoot,
  CallContext,
  LandedPart,
  Landing,
  LandingNow,
  TenantId as TenantText,
} from '@omne-harness/dispatch-contract'
import {
  access,
  tenantCodec,
  workspaceCodec,
  type Access,
  type TenantId,
} from '@omne-harness/legal-identity'
import {
  instanceId,
  lineOfWork,
  operationId,
  type CopyNotBuilt,
  type CopySettings,
  type CopyStands,
  type CopyWhy,
  type FilesNamed,
  type LineOfWork,
  type RootOfWork,
  type WorkspaceCopies,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import type { ActionStanding, ToolCallAsked } from '../authorization/action-standing.ts'
import { filesText, reasonText, recordText, whyText } from './words.ts'

const FILES_NAMED = 10
const REASON_MOST = 4_000
const MIB = 1024 * 1024
const UNAVAILABLE = { kind: 'unavailable' } as const

export type DispatchSidePorts = Readonly<{
  copies(): WorkspaceCopies<unknown> | undefined
  instances(): Pick<WorkspaceInstances<unknown>, 'verify'> | undefined
  asSession(tenant: TenantId, session: string): Promise<unknown>
}>

export function notBuiltText(refusal: CopyNotBuilt): string {
  switch (refusal.why) {
    case 'unsupported':
      return reasonText(refusal.reason)
    case 'settings-unreadable':
      return `${refusal.file} cannot be read: ${reasonText(refusal.reason)}`
    case 'no-room':
      return `the disk has ${String(Math.ceil(refusal.missingBytes / MIB))} MiB too little for a copy`
    case 'too-many':
      return `${String(refusal.most)} copies are there already, and none of them is done with; the oldest: ${refusal.oldest.map(({ name }) => name).join(', ')}`
    case 'stopped':
      return 'the laying of the copies was stopped'
    case 'bad-request':
      return 'the copies were asked for in a way that is none'
  }
}

const lineNamed = (line: string): LineOfWork => {
  const named = lineOfWork(line)
  if (named === null) throw new TypeError(`${line} names no line of work`)
  return named
}
const refused = (reason: string): LayAnswer => ({ kind: 'refused', reason })

type Placed = Readonly<{ root: AttachedRoot; asked: RootOfWork; below: string }>
const isPlaced = (each: Placed | LayAnswer): each is Placed => 'asked' in each

export function createIsolatedCopies(ports: DispatchSidePorts): IsolatedCopies {
  async function asDispatcher(tenant: TenantText, session: string) {
    const legal = tenantCodec.parse(tenant)
    if (!legal.ok) return null
    const principal = await ports.asSession(legal.value, session)
    return principal === null ? null : access(principal, legal.value)
  }

  /** A root may be a directory below the instance it is of: it is there below the copy as well. */
  async function placed(caller: Access<unknown>, root: AttachedRoot): Promise<Placed | LayAnswer> {
    const workspace = workspaceCodec.parse(root.workspace)
    const instance = instanceId(root.instance)
    if (!workspace.ok || instance === null) return refused(`${root.name} names no workspace`)
    const asked = { workspace: workspace.value, instance, isReadOnly: !root.writable }
    const there = await ports.instances()?.verify(caller, asked)
    if (there === undefined || there.kind === 'unavailable') return UNAVAILABLE
    if (there.kind !== 'attachable') return refused(`${root.name} cannot be used now`)
    return { root, asked, below: relative(there.directory, root.directory) }
  }

  return {
    async lay(tenant, { operation, line, dispatcher, name, roots }) {
      const copies = ports.copies()
      const caller = await asDispatcher(tenant, dispatcher)
      if (copies === undefined || caller === null) return UNAVAILABLE
      const all = await Promise.all(roots.map(root => placed(caller, root)))
      const failed = all.find(each => 'kind' in each)
      if (failed !== undefined) return failed
      const known = all.filter(isPlaced)
      const built = await copies.build(caller, {
        operation: operationId(operation)!,
        line: lineNamed(line),
        name,
        roots: known.map(({ asked }) => asked),
      })
      switch (built.kind) {
        case 'built':
          return {
            kind: 'laid',
            roots: known.flatMap(({ root, asked, below }) => {
              const at = built.roots.find(({ of }) => of === asked)
              if (at === undefined || at.copy === null) return []
              const { copy, directory } = at
              return { at: root.at, source: root.directory, root: join(directory, below), copy }
            }),
          }
        case 'refused':
          return refused(notBuiltText(built.refusal))
        case 'conflict':
          return refused('the same work asked for copies of other workspaces before')
        case 'unknown':
          return { kind: 'unknown' }
        case 'not-permitted':
        case 'instance-unavailable':
          return refused('a workspace of this work cannot be used now')
        case 'unavailable':
          return UNAVAILABLE
      }
    },

    async discard(tenant, { line, dispatcher }) {
      const copies = ports.copies()
      const caller = await asDispatcher(tenant, dispatcher)
      if (copies === undefined || caller === null) return 'unknown'
      const stands = await copies.stands(caller, lineNamed(line))
      if (stands.kind !== 'read') return 'unknown'
      for (const { copy } of stands.copies) {
        if (copy.state.kind === 'closed') continue
        if ((await copies.discard(caller, copy.copy)).kind !== 'closed') return 'unknown'
      }
      return 'discarded'
    },

    async landing(tenant, line) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return UNAVAILABLE
      const stands = await ports.copies()?.stands(access(null, legal.value), lineNamed(line))
      return stands?.kind === 'read'
        ? { kind: 'read', value: landingNow(stands.copies) }
        : UNAVAILABLE
    },
  }
}

const namedHere = ({ count, first }: FilesNamed) => ({ count, first: first.slice(0, FILES_NAMED) })

const partOf = ({ copy, sourceAt, landed, left }: CopyStands): LandedPart => ({
  source: sourceAt,
  copy: copy.copy,
  landed: namedHere(landed.files),
  left: 'unread' in left ? null : namedHere(left),
  checked: landed.checked,
})

function heldBy({ copy, left, repositories }: CopyStands): Landing['kind'] | null {
  switch (copy.state.kind) {
    case 'rework':
      return 'sent-back'
    case 'unfinished':
      return 'stopped'
    default: {
      const isStopped = copy.why !== null && copy.state.kind !== 'closed'
      if ('unread' in left) return isStopped ? 'stopped' : 'unknown'
      if (left.count === 0 && repositories.count === 0) return null
      return isStopped ? 'stopped' : 'open'
    }
  }
}

const isNothing = (left: CopyStands['left']) => 'count' in left && left.count === 0

export function landingNow(copies: readonly CopyStands[]): LandingNow {
  if (copies.some(({ copy }) => copy.state.kind === 'landing')) return { kind: 'landing' }
  const parts = copies.map(partOf)
  const putOff = copies.find(({ putOff: why, left }) => why !== null && !isNothing(left))
  if (putOff !== undefined)
    return { kind: 'put-off', reason: putOff.putOff!.slice(0, REASON_MOST), parts }
  const held = copies.find(each => heldBy(each) !== null)
  if (held !== undefined) {
    const { why } = held.copy
    const { putAside } = held
    const told = putAside === null ? '' : `.${recordText(putAside.landing)}`
    const unread =
      'unread' in held.left ? `the copy cannot be read: ${reasonText(held.left.unread)}` : null
    const own = held.repositories.count === 0 ? null : `${OWN}: ${filesText(held.repositories)}`
    const parted = [why === null ? unread : whyText(why), own].filter(text => text !== null)
    const said = parted.length === 0 ? null : parted.join('; ')
    const unseen = held.landed.isUnseen ? UNSEEN : ''
    const reason = said === null ? null : `${said}${unseen}${told}`.slice(0, REASON_MOST - 300)
    const isTheirs = why !== null && reason !== null && isForPeople(why)
    const next = isTheirs ? `${reason.endsWith('.') ? '' : '.'} ${LEAVE_IT}` : ''
    return { kind: heldBy(held)!, reason: reason && `${reason}${next}`, parts }
  }
  const isLanded = parts.some(({ landed }) => landed.count > 0)
  return { kind: isLanded ? 'landed' : 'no-changes', reason: null, parts }
}

function isForPeople(why: CopyWhy): boolean {
  switch (why.kind) {
    case 'other-branch':
    case 'under-way':
    case 'not-permitted':
      return true
    case 'cannot-write':
      return why.files.some(({ why: each }) => each === 'read-only' || each === 'not-allowed')
    default:
      return false
  }
}

const LEAVE_IT =
  'Do not bring them into the source yourself, nor change what keeps them out: that is for the person, so tell them. Once it is out of the way, send that session a message to go on, and its changes are taken in.'
const OWN =
  'repositories made in the copy stay there and are never taken into the source, so copy out by hand what is needed of them'
const UNSEEN = '. How far the writing came could not be seen, so some of its files may not be there'

type Foreseen = Readonly<{ use: ForeseenGate['use']; call: ToolCallAsked; about: string }>

/** Both change files, one in the copy and one in the source: the file tool has one gate for it, wherever the file is. */
const CHANGES: readonly Foreseen[] = [
  {
    use: 'change-copy',
    call: { tool: 'Files', command: 'write', params: { path: '.', text: '', mode: 'create' } },
    about: 'the Files tool, write',
  },
  {
    use: 'write-source',
    call: { tool: 'Files', command: 'write', params: { path: '.', text: '', mode: 'create' } },
    about: 'the Files tool, write',
  },
]
const running = (
  use: 'run-prepare' | 'run-check',
  intent: string,
  command: string | null,
): readonly Foreseen[] =>
  command === null
    ? []
    : [
        {
          use,
          call: { tool: 'Shell', command: 'execute', intent, params: { script: command } },
          about: command,
        },
      ]

/** What only the one doing of it was allowed for is asked again there. Where a person is asked at each, nothing can be carried, so there it is not allowed. */
function standsThere({ stands, isOnce, asksEach }: ActionStanding): ActionStanding['stands'] {
  if (stands === 'unavailable' || stands === 'denied') return stands
  if (asksEach === true) return 'denied'
  return isOnce === true ? 'asks' : stands
}

export type ForeseeingPorts = Readonly<{
  /** How a call would stand for the dispatching session now. Null: the session cannot be told now. */
  standing(ctx: CallContext): Promise<((call: ToolCallAsked) => Promise<ActionStanding>) | null>
  /** What the project of a root names to be run in a copy: first, and before it lands. */
  commandsOf(
    ctx: CallContext,
    root: AttachedRoot,
  ): Promise<Pick<CopySettings, 'prepare' | 'check'> | 'unavailable'>
}>

export const createCopyPermissions = (ports: ForeseeingPorts): CopyPermissions => ({
  async foresee(ctx, roots) {
    const standing = await ports.standing(ctx)
    if (standing === null) return UNAVAILABLE
    const asked: Foreseen[] = [...CHANGES]
    for (const root of roots.filter(({ writable }) => writable)) {
      const commands = await ports.commandsOf(ctx, root)
      if (commands === 'unavailable') return UNAVAILABLE
      const { prepare, check } = commands
      asked.push(...running('run-prepare', 'prepare the copy', prepare))
      asked.push(...running('run-check', 'check the work before it lands', check))
    }
    const gates: ForeseenGate[] = []
    for (const { use, call, about } of asked) {
      const here = await standing(call)
      const stands = standsThere(here)
      if (stands === 'unavailable') return UNAVAILABLE
      gates.push({ use, about, stands, gate: here.gate })
    }
    return { kind: 'read', value: gates }
  },
})
