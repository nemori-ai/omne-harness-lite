import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import {
  destinationOf,
  type FacilityGuard,
  type FilesScope,
  type OpenedDestination,
  type OriginRef,
  type ReachAnswer,
} from '@omne-harness/execution-environment-contract'
import {
  REACH_GATE,
  pinnedFiles,
  reachGateOf,
  type FixedToolRequest,
} from '@omne-harness/tool-contract'
import { canonicalText } from '@omne-harness/authorization'
import type { ConnectStanding } from './connect-standing.ts'
import type { SessionActionStanding } from '../authorization/action-standing.ts'
import type { LocalToolRuntimeInput } from '@omne-harness/tool-host-local/cordis'
import type { ReleaseToolIdentity } from './access.ts'

export type SandboxedRequest = Parameters<
  LocalToolRuntimeInput['environment']['plan']['binding']
>[0]

const SYSTEM = ['/System', '/Library', '/usr', '/bin', '/sbin', '/etc', '/private/etc', '/opt']
const isIn = (path: string, root: string) => path === root || path.startsWith(`${root}/`)

/** The home, whatever holds it, and the system are no place to give up to a command as a whole. */
const isTooWide = (path: string, home: string) =>
  dirname(path) === path || isIn(home, path) || SYSTEM.some(root => isIn(path, root))

const startIn = ({ arguments: given }: FixedToolRequest): string | undefined => {
  const call: unknown = JSON.parse(given.effective)
  const params: unknown =
    typeof call === 'object' && call !== null ? Reflect.get(call, 'params') : null
  const cwd: unknown =
    typeof params === 'object' && params !== null ? Reflect.get(params, 'cwd') : null
  return typeof cwd === 'string' ? cwd : undefined
}

/** What a sandbox of this call may touch: outside a workspace nothing bounds what the call writes, and a command still writes only where it starts. */
function sandboxedFiles(
  request: FixedToolRequest,
  directory: FixedToolRequest['directory'],
  home = homedir(),
): FilesScope | undefined {
  if (directory === undefined) return undefined
  const files = pinnedFiles(directory)
  if (files?.write !== undefined) return files
  if (directory.roots?.some(({ workspace }) => workspace !== null) === true) return files ?? {}
  const cwd = startIn(request)
  const start = cwd === undefined ? directory.path : resolve(directory.path ?? '/', cwd)
  return { ...files, write: start === null || isTooWide(start, home) ? [] : start }
}

const knownTo = (request: FixedToolRequest, key: string): boolean =>
  reachGateOf(request.availability.definition, request.command)?.gate.known?.includes(key) === true

/** The destination this call named and was let through to, open for what it starts from the beginning. */
function openedBy(request: FixedToolRequest): readonly OpenedDestination[] {
  const { releaseTarget } = request
  const destination = releaseTarget === undefined ? undefined : destinationOf(releaseTarget)
  if (destination === undefined || !reachGateOf(request.availability.definition, request.command))
    return []
  const because = 'the call named it and was let through'
  const isKnown = knownTo(request, destination.key)
  return [{ destination, by: { kind: 'open', because, ...(isKnown && { only: 'public' }) } }]
}

export function givenInSandbox(
  request: FixedToolRequest,
  directory: FixedToolRequest['directory'],
): Readonly<{ files?: FilesScope; opened: readonly OpenedDestination[] }> {
  const files = sandboxedFiles(request, directory)
  return { ...(files && { files }), opened: openedBy(request) }
}

/** The argument a call names a destination by, if its command has one. */
function namedBy({ availability, command }: FixedToolRequest): string | undefined {
  const { definition } = availability
  if (definition.kind !== 'commands') return undefined
  const release = definition.commands.find(({ name }) => name === command)?.release
  return release !== undefined && 'gates' in release && release.select.given === REACH_GATE
    ? release.select.field
    : undefined
}

const BECAUSE: Readonly<Record<string, string>> = {
  verdict: 'the settings let this tool connect there',
  session: 'let through for this session',
  carried: 'let through by whoever dispatched this session',
  'skip-ask': 'this session goes on without asking',
  review: 'another model looked at it first and let it through',
}

/** What a tool made here is told of a destination nobody has decided about. */
function toldByConnects(key: string, declared: ConnectStanding): ReachAnswer {
  if (declared === 'allowed') return { kind: 'open', because: 'the user allowed this tool to' }
  if (declared === 'unavailable') return { kind: 'unavailable' }
  const why = 'the user has not allowed this tool to connect there'
  return declared === 'not-allowed'
    ? { kind: 'shut', why, next: `the user can allow ${key} in the settings of this tool` }
    : {
        kind: 'shut',
        why,
        next: `a tool the user holds lists ${key} under connects in its tool.json, and the user then allows it in the settings of the tool`,
      }
}

function toldBy(
  request: FixedToolRequest,
  key: string,
  found: Awaited<ReturnType<SessionActionStanding['reaching']>>,
): ReachAnswer {
  if (found.stands === 'allowed')
    return found.isKnown
      ? { kind: 'open', because: 'a public package registry', only: 'public' }
      : { kind: 'open', because: BECAUSE[found.by] ?? 'let through' }
  if (found.stands === 'unavailable') return { kind: 'unavailable' }
  if (found.stands === 'denied')
    return {
      kind: 'shut',
      why: found.said ?? 'the settings do not let this tool connect there',
    }
  const field = namedBy(request)
  const next =
    field === undefined
      ? `the user can let this tool connect to ${key} in the settings`
      : `make the call again with ${field}: "${key}", and the user is asked`
  return {
    kind: 'shut',
    why: found.said ?? 'the user has to decide about this destination first',
    next,
  }
}

type Ports = Readonly<{
  identity: Pick<ReleaseToolIdentity, 'sessionWork'>
  requestOf(origin: OriginRef): SandboxedRequest | undefined
  standing?: (() => SessionActionStanding | undefined) | undefined
  connects?:
    | ((
        tenant: SandboxedRequest['tenant'],
        definition: FixedToolRequest['availability']['definition'],
        destination: string,
      ) => Promise<ConnectStanding>)
    | undefined
  warn?: ((text: string) => void) | undefined
}>

/** By the judgement a call that named the destination gets, with nobody to ask while a connection waits. */
export const reachingOf =
  ({
    identity,
    requestOf,
    standing,
    connects,
    warn,
  }: Ports): NonNullable<FacilityGuard<unknown>['reach']> =>
  async ({ destination: { key }, origin, signal }) => {
    const asked = requestOf(origin)
    const service = standing?.()
    if (asked === undefined || service === undefined) return { kind: 'unavailable' }
    const { tenant, principal, call, request } = asked
    const work = await identity.sessionWork(principal, tenant)
    if (work.kind === 'unavailable') {
      warn?.(`where a program connects could not be judged: ${work.diagnostic}`)
      return { kind: 'unavailable' }
    }
    if (work.kind === 'denied')
      return {
        kind: 'shut',
        why: 'nothing says for a call made by hand where its programs connect',
      }
    const { definition } = request.availability
    const found = await service.reaching(
      { principal: work.principal, tenant, execution: null },
      { definition, command: request.command, effectiveArguments: request.arguments.effective },
      key,
      definition.kind === 'function'
        ? undefined
        : { session: work.session, raising: canonicalText(['connection', call]), signal },
    )
    const undecided = found.stands === 'asks' || found.stands === 'reviews'
    return undecided && definition.kind === 'function' && connects !== undefined
      ? toldByConnects(key, await connects(tenant, definition, key))
      : toldBy(request, key, found)
  }
