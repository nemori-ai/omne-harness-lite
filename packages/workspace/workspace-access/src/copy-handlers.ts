import {
  createChangeObservation,
  type AccessContribution,
  type FrameOf,
  type FrameSource,
} from '@omne-harness/access-cordis-contract'
import {
  workspaceCodec,
  workspaceEquals,
  type Access,
  type TenantId,
  type WorkspaceId,
} from '@omne-harness/legal-identity'
import {
  FILE_PAGES,
  inWords,
  landingId,
  operationId,
  relativePath,
  type CopyDetail,
  type InstanceId,
  type LandingId,
  type LandingTold,
  type LineOfWork,
  type OperationId,
  type Toward,
} from '@omne-harness/workspace-contract'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { copyBody, landingBody, landingReadBody, lookedBody, type LinesNow } from './copy-bodies.ts'
import type { WorkspaceCopyFaces } from './ports.ts'
import {
  DENIED,
  invalid,
  notReached,
  prepare,
  UNAVAILABLE,
  type Login,
  type WorkspaceContributionInput,
} from './prepare.ts'

type Operations = AccessContribution<WorkspaceProtocol>['operations']
type Moves = 'undo-landing' | 'redo-landing' | 'sort-out-landing'
type Acts = Moves | 'discard-copy' | 'bring-back-copy' | 'continue-copy'
type Reads = 'list-copies' | 'look-at-copy' | 'list-landings' | 'read-landing' | 'read-landed-file'
type Handlers = Pick<Operations, Acts | `query-${Acts}` | Reads>
type ObserveCopies = WorkspaceProtocol['observations']['observe-copies']
type Body<N extends keyof Handlers> = Parameters<Handlers[N]>[1]

const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
const DONE = { outcome: 'succeeded', body: {} } as const
const NO_CHANGE = { outcome: 'no-change', body: {} } as const
const CONFLICT = { outcome: 'conflict', body: {} } as const
const NOT_COMMITTED = { outcome: 'not-committed', body: {} } as const
const AT_ONCE = { most: 100, usual: 50 }
const NO_LINES: LinesNow = new Map()

type InWorkspace = Readonly<{ tenant: TenantId; workspace: string }>
type Ready = WorkspaceCopyFaces & Readonly<{ caller: Access<unknown>; workspace: WorkspaceId }>
type OfCopy = InWorkspace & Readonly<{ copy: string }>
type OfLanding = InWorkspace & Readonly<{ landing: string }>
type Named<B> = B & Readonly<{ operation: string }>

const asCopy = (copy: string) => copy as InstanceId
const linesOf = (copies: readonly CopyDetail[]): readonly LineOfWork[] =>
  copies.flatMap(({ isOwn, line }) => (isOwn ? [line] : []))
const linesIn = (landings: readonly LandingTold[]): readonly LineOfWork[] =>
  landings.flatMap(({ standing }) =>
    standing.kind === 'entangled' && standing.sorting.kind !== 'nobody'
      ? [standing.sorting.line]
      : [],
  )

function stepsOf(input: WorkspaceContributionInput) {
  /** Copies and landings are named alone, so each is asked whether it is of the workspace that is named with it. */
  const inWorkspace =
    <B extends InWorkspace, R>(run: (ready: Ready, body: B) => Promise<R>) =>
    async (call: Readonly<{ principal: Login }>, body: B) => {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      const { copies } = ready.faces
      if (copies === null) return UNAVAILABLE
      const workspace = workspaceCodec.parse(body.workspace)
      if (!workspace.ok) return DENIED
      try {
        return await run({ ...copies, caller: ready.caller, workspace: workspace.value }, body)
      } catch {
        return UNAVAILABLE
      }
    }

  /** After the operation has a name, an answer that is lost is not known to be one that was never done. */
  const acting = <B extends Named<InWorkspace>, R>(
    run: (ready: Ready, body: B, operation: OperationId) => Promise<R>,
  ) =>
    inWorkspace(async (ready, body: B) => {
      const operation = operationId(body.operation)
      if (operation === null) return invalid('invalid-request')
      return run(ready, body, operation).catch(() => UNKNOWN)
    })
  const recalling = <B extends Named<InWorkspace>, R>(
    run: (ready: Ready, body: B, operation: OperationId) => Promise<R>,
  ) =>
    inWorkspace(async (ready, body: B) => {
      const operation = operationId(body.operation)
      return operation === null ? NOT_COMMITTED : run(ready, body, operation)
    })

  const now = async ({ lines, caller }: Ready, of: readonly LineOfWork[]): Promise<LinesNow> =>
    of.length === 0 ? NO_LINES : lines.now(caller, [...new Set(of)])

  async function copyIn({ copies, caller, workspace }: Ready, { copy }: OfCopy) {
    const looked = await copies.look(caller, asCopy(copy))
    if (looked.kind !== 'read') return looked.kind === 'not-permitted' ? DENIED : UNAVAILABLE
    return workspaceEquals(looked.copy.workspace, workspace) ? looked : DENIED
  }

  async function landingIn(
    ready: Ready,
    { landing }: OfLanding,
  ): Promise<LandingId | ReturnType<typeof notReached>> {
    const id = landingId(landing)
    if (id === null) return DENIED
    const read = await ready.copies.landed.told(ready.caller, id)
    if (read.kind !== 'read') return notReached(read)
    return workspaceEquals(read.value.workspace, ready.workspace) ? id : DENIED
  }

  return { inWorkspace, acting, recalling, now, copyIn, landingIn }
}
type Steps = ReturnType<typeof stepsOf>

function copyHandlers({ inWorkspace, acting, recalling, now, copyIn }: Steps) {
  const wasAsked = (what: 'discard' | 'bring-back' | 'continue') =>
    recalling(
      async ({ copies, caller, lines }, body: Named<OfCopy & { session?: string }>, operation) => {
        const line = body.session === undefined ? null : await lines.lineOf(caller, body.session)
        const asked = { operation, what, copy: asCopy(body.copy), ...(line !== null && { line }) }
        const known = await copies.wasAsked(caller, asked)
        if (known === 'unavailable') return UNAVAILABLE
        return known === 'done' ? DONE : NOT_COMMITTED
      },
    )

  return {
    'list-copies': inWorkspace(async (ready, body: Body<'list-copies'>) => {
      const { copies, caller, workspace } = ready
      const listed = await copies.list(caller, workspace)
      if (listed.kind !== 'read') return listed.kind === 'not-permitted' ? DENIED : UNAVAILABLE
      const isClosed = ({ stage }: CopyDetail) => Number(stage.kind === 'closed')
      const all = listed.copies
        .filter(({ source }) => body.source === undefined || source === body.source)
        .toSorted(
          (one, other) =>
            isClosed(one) - isClosed(other) ||
            other.changedAtMs - one.changedAtMs ||
            (one.copy < other.copy ? -1 : 1),
        )
      const from =
        body.after === undefined ? 0 : all.findIndex(({ copy }) => copy === body.after) + 1
      if (body.after !== undefined && from === 0) return invalid('invalid-request')
      const limit = Math.max(1, Math.min(body.limit ?? AT_ONCE.usual, AT_ONCE.most))
      const page = all.slice(from, from + limit)
      const lines = await now(ready, linesOf(page))
      return {
        outcome: 'succeeded',
        body: {
          copies: page.map(each => copyBody(each, lines)),
          next: from + limit < all.length ? (page.at(-1)?.copy ?? null) : null,
          support:
            listed.support.kind === 'supported'
              ? listed.support
              : { ...listed.support, reason: inWords(listed.support.reason) },
        },
      } as const
    }),
    'look-at-copy': inWorkspace(async (ready, body: Body<'look-at-copy'>) => {
      const looked = await copyIn(ready, body)
      if ('outcome' in looked) return looked
      const lines = await now(ready, linesOf([looked.copy]))
      return { outcome: 'succeeded', body: lookedBody(looked, lines) } as const
    }),

    'discard-copy': acting(async (ready, body: Body<'discard-copy'>, operation) => {
      const { copies, caller } = ready
      const looked = await copyIn(ready, body)
      if ('outcome' in looked) return looked
      const wasClosed = looked.copy.state.kind === 'closed'
      const known = await copies.wasAsked(caller, {
        operation,
        what: 'discard',
        copy: asCopy(body.copy),
      })
      if (known === 'conflict') return CONFLICT
      const closed = await copies.discard(caller, asCopy(body.copy), operation)
      switch (closed.kind) {
        case 'closed': {
          const { state } = closed.copy
          const keptUntilMs = state.kind === 'closed' ? state.keptUntilMs : 0
          const inSource =
            closed.inSource === null
              ? null
              : { count: closed.inSource.count, first: [...closed.inSource.first] }
          const isAgain = wasClosed && known === 'not-done'
          return {
            outcome: isAgain ? 'no-change' : 'succeeded',
            body: { inSource, keptUntilMs },
          } as const
        }
        case 'refused':
          return invalid(closed.reason === 'partly-in-source' ? closed.reason : 'being-written')
        case 'not-permitted':
          return DENIED
        case 'unavailable':
          return UNAVAILABLE
      }
    }),
    'query-discard-copy': recalling(async (ready, body: Body<'query-discard-copy'>, operation) => {
      const { copies, caller } = ready
      const copy = asCopy(body.copy)
      const known = await copies.wasAsked(caller, { operation, what: 'discard', copy })
      if (known === 'unavailable') return UNAVAILABLE
      const looked = known === 'done' ? await copyIn(ready, body) : NOT_COMMITTED
      if ('outcome' in looked) return looked
      const { state } = looked.copy
      const keptUntilMs = state.kind === 'closed' ? state.keptUntilMs : 0
      return { outcome: 'succeeded', body: { inSource: null, keptUntilMs } } as const
    }),
    'bring-back-copy': acting(async (ready, body: Body<'bring-back-copy'>, operation) => {
      const { copies, caller } = ready
      const looked = await copyIn(ready, body)
      if ('outcome' in looked) return looked
      const copy = asCopy(body.copy)
      const known = await copies.wasAsked(caller, { operation, what: 'bring-back', copy })
      if (known === 'conflict') return CONFLICT
      if (known === 'done') return DONE
      const back = await copies.bringBack(caller, copy, operation)
      switch (back.kind) {
        case 'open':
          return DONE
        case 'no-change':
          return NO_CHANGE
        case 'refused':
          return invalid(back.reason)
        case 'too-many':
          return { outcome: 'limited', body: { what: 'copies', most: back.most } } as const
        case 'no-room': {
          const { missingBytes } = back
          return { outcome: 'limited', body: { what: 'disk', missingBytes } } as const
        }
        case 'conflict':
          return CONFLICT
        case 'not-permitted':
          return DENIED
        case 'unknown':
          return UNKNOWN
        case 'unavailable':
          return UNAVAILABLE
      }
    }),
    'query-bring-back-copy': wasAsked('bring-back'),
    'continue-copy': acting(async (ready, body: Body<'continue-copy'>, operation) => {
      const { copies, caller, lines } = ready
      const looked = await copyIn(ready, body)
      if ('outcome' in looked) return looked
      const copy = asCopy(body.copy)
      const line = await lines.lineOf(caller, body.session)
      if (line === null) return invalid('no-session')
      const known = await copies.wasAsked(caller, { operation, what: 'continue', copy, line })
      if (known === 'conflict') return CONFLICT
      if (known === 'done') return DONE
      const isIn = await lines.isIn(caller, body.session, copy)
      if (isIn === 'unavailable') return UNAVAILABLE
      if (!isIn) return invalid('not-in-copy')
      const answer = await copies.continueWith(caller, copy, line, operation)
      switch (answer.kind) {
        case 'done':
          return DONE
        case 'no-change':
          return NO_CHANGE
        case 'refused':
          return invalid(answer.reason)
        case 'conflict':
          return CONFLICT
        case 'not-permitted':
          return DENIED
        case 'unknown':
          return UNKNOWN
        case 'unavailable':
          return UNAVAILABLE
      }
    }),
    'query-continue-copy': wasAsked('continue'),
  }
}

function landingHandlers({ inWorkspace, acting, recalling, now, landingIn }: Steps) {
  const move = (toward: Toward) =>
    acting(async (ready, body: Named<OfLanding>, operation) => {
      const landing = await landingIn(ready, body)
      if (typeof landing !== 'string') return landing
      const asked = { operation, landing, toward, by: null }
      const moved = await ready.copies.landed.move(ready.caller, asked)
      switch (moved.kind) {
        case 'accepted':
          return DONE
        case 'no-change':
          return NO_CHANGE
        case 'going':
        case 'entangled':
        case 'kept-no-more':
          return invalid(moved.kind)
        case 'conflict':
          return CONFLICT
        case 'unknown':
          return UNKNOWN
        default:
          return notReached(moved)
      }
    })
  const moved = (toward: Toward) =>
    recalling(async (ready, body: Named<OfLanding>, operation) => {
      const landing = await landingIn(ready, body)
      if (typeof landing !== 'string') return landing
      const asked = { operation, landing, toward }
      const known = await ready.copies.landed.wasAsked(ready.caller, asked)
      switch (known.kind) {
        case 'accepted':
          return DONE
        case 'not-accepted':
        case 'conflict':
          return NOT_COMMITTED
        default:
          return notReached(known)
      }
    })

  return {
    'list-landings': inWorkspace(async (ready, body: Body<'list-landings'>) => {
      const { copies, caller, workspace } = ready
      const listed = await copies.landed.list(
        caller,
        { workspace, instance: asCopy(body.source) },
        { before: body.after ?? null, limit: body.limit ?? AT_ONCE.usual },
      )
      if (listed.kind !== 'read') return notReached(listed)
      const lines = await now(ready, linesIn(listed.landings))
      const { landings, next } = listed
      return {
        outcome: 'succeeded',
        body: { landings: landings.map(each => landingBody(each, lines)), next },
      } as const
    }),
    'read-landing': inWorkspace(async (ready, body: Body<'read-landing'>) => {
      const landing = await landingIn(ready, body)
      if (typeof landing !== 'string') return landing
      const read = await ready.copies.landed.read(ready.caller, landing)
      if (read.kind !== 'read') return notReached(read)
      const lines = await now(ready, linesIn([read.value.landing]))
      return { outcome: 'succeeded', body: landingReadBody(read.value, lines) } as const
    }),
    'read-landed-file': inWorkspace(async (ready, body: Body<'read-landed-file'>) => {
      const landing = await landingIn(ready, body)
      if (typeof landing !== 'string') return landing
      const path = relativePath(body.path)
      const { side, from = 0, limit = FILE_PAGES.partBytes } = body
      if (path === null || limit < 1) return invalid('invalid-request')
      const range = { from, bytes: Math.min(limit, FILE_PAGES.partBytes) }
      const of = { landing, path, side }
      const read = await ready.copies.landed.readFile(ready.caller, of, range)
      if (read.kind !== 'read') return notReached(read)
      const { value } = read
      if (value.kind === 'not-found')
        return { outcome: 'not-found', body: { what: value.what } } as const
      if (value.kind === 'too-large')
        return { outcome: 'not-found', body: { what: 'contents' } } as const
      return { outcome: 'succeeded', body: value } as const
    }),
    'undo-landing': move('out'),
    'query-undo-landing': moved('out'),
    'redo-landing': move('in'),
    'query-redo-landing': moved('in'),
    'sort-out-landing': acting(async (ready, body: Body<'sort-out-landing'>, operation) => {
      const landing = await landingIn(ready, body)
      if (typeof landing !== 'string') return landing
      const line = await ready.lines.lineOf(ready.caller, body.session)
      if (line === null) return invalid('no-session')
      const answer = await ready.copies.landed.sortOut(ready.caller, { operation, landing, line })
      switch (answer.kind) {
        case 'accepted':
          return DONE
        case 'no-change':
          return NO_CHANGE
        case 'not-entangled':
          return invalid('not-entangled')
        case 'conflict':
          return CONFLICT
        case 'unknown':
          return UNKNOWN
        default:
          return notReached(answer)
      }
    }),
    'query-sort-out-landing': recalling(
      async (ready, body: Body<'query-sort-out-landing'>, operation) => {
        const landing = await landingIn(ready, body)
        if (typeof landing !== 'string') return landing
        const line = await ready.lines.lineOf(ready.caller, body.session)
        if (line === null) return NOT_COMMITTED
        const of = { operation, landing, line }
        const known = await ready.copies.landed.wasGiven(ready.caller, of)
        if (known === 'unavailable') return UNAVAILABLE
        return known === 'accepted' ? DONE : NOT_COMMITTED
      },
    ),
  }
}

export function createCopyHandlers(input: WorkspaceContributionInput): Handlers {
  const steps = stepsOf(input)
  const handlers = { ...copyHandlers(steps), ...landingHandlers(steps) }
  return handlers as Handlers
}

const CHANGED: FrameOf<ObserveCopies> = Object.freeze({ kind: 'changed' })

/** Whoever may look at the workspace hears that something of it may have changed, and reads again. */
export function createCopyObservation(
  input: WorkspaceContributionInput,
): FrameSource<ObserveCopies> {
  return createChangeObservation<ObserveCopies>({
    async admits(login, open) {
      const ready = await prepare(input, login, open.tenant)
      if (ready.outcome !== null) return ready.outcome
      const { copies } = ready.faces
      const workspace = workspaceCodec.parse(open.workspace)
      if (!workspace.ok) return 'denied'
      if (copies === null) return 'basis-unavailable'
      const may = await copies.copies.mayLook(ready.caller, workspace.value)
      if (may === 'unavailable') return 'basis-unavailable'
      return may ? 'admitted' : 'denied'
    },
    subscribe({ tenant, workspace }, listener) {
      const parsed = workspaceCodec.parse(workspace)
      if (!parsed.ok) return undefined
      return input.copyChanges(tenant, parsed.value, {
        changed: () => listener.changed(),
        closed: listener.closed,
      })
    },
    frame: CHANGED,
  })
}
