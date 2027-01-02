import { dirname, isAbsolute, resolve } from 'node:path'
import { release as osRelease } from 'node:os'
import {
  fileEffects,
  originRef,
  scopeRoots,
  segmentsBelow,
  type EnvironmentBinding,
  type FacilityGuard,
  type FacilityKey,
  type FileEffect,
  type FilesScope,
  type IsolationClaim,
  type OriginRef,
  type ScopedFileOperation,
} from '@omne-harness/execution-environment-contract'
import {
  canonicalHostPath,
  excludedOnHost,
  hostObjectToken,
  hostPathStyle,
  hostSegmentsBelowRoot,
} from '@omne-harness/execution-environment-host-local'
import { SANDBOX_CLAIMS, SANDBOX_PROVIDER } from '@omne-harness/execution-environment-sandbox'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SchemaProvider } from '@omne-harness/schema-provider'
import { canonicalDigest } from '@omne-harness/tool'
import { pinnedFiles, pinnedRoots, type ToolFailure } from '@omne-harness/tool-contract'
import { describedAdoption, type AdmittedDirectory } from '@omne-harness/tool-contract/provider'
import {
  createEnvironmentResourceLedger,
  createEnvironmentStateStore,
  createRetainedTerminalLedger,
  type ArgumentsCheck,
  type EnvironmentStateStore,
} from '@omne-harness/tool-host-local'
import type { LocalToolRuntimeInput } from '@omne-harness/tool-host-local/cordis'
import { environmentNeedSchemaRef } from '@omne-harness/execution-environment-contract'
import { instanceId, type InstanceId } from '@omne-harness/workspace-contract'
import {
  HOST_RELEASE,
  releasesToHost,
  standingAt,
  type ToolPlaces,
} from '../../entry/tool-layers.ts'
import { readEnvironmentNeed } from '../tool-host/release-author.ts'
import type { ReleaseToolIdentity } from './access.ts'
import { admittedDirectory, type StandingSources } from './call-standing.ts'
import { givenInSandbox, reachingOf, type SandboxedRequest } from './sandboxed-call.ts'
import { callKeyOf, lateStore, type PinnedPlace, type ToolRuntimeHolder } from './holder.ts'

type EnvironmentInput = LocalToolRuntimeInput['environment']
type Preparation = Parameters<EnvironmentInput['plan']['ledger']>[0]

export const RELEASE_ENVIRONMENT_ADOPTION = describedAdoption({
  owner: '@omne-harness/harness-server',
  name: 'host-machine-environment',
  revision: '1',
})

export type ReleaseEnvironmentOptions = StandingSources &
  Readonly<{
    commitAttempts: number
    standing?: Parameters<typeof reachingOf>[0]['standing']
    connects?: Parameters<typeof reachingOf>[0]['connects']
    schemaProvider: () => SchemaProvider | null
    places: ToolPlaces
    checkArguments: ArgumentsCheck<unknown>
    warn?(text: string): void
    settledIn?(instance: InstanceId): void
  }>

const unavailable = (dependency: string, diagnostic: string) =>
  fail({ kind: 'unavailable' as const, dependency, diagnostic })

const missingCodes = new Set(['ENOENT', 'ENOTDIR'])

function codeOf(error: unknown): string {
  const code = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined
  return typeof code === 'string' ? code : 'no-code'
}

function missing(error: unknown): boolean {
  return missingCodes.has(codeOf(error))
}

export async function placeAgainstRoot(
  root: string,
  path: string,
  follow: boolean,
): Promise<'root' | 'inside' | 'outside'> {
  const target = resolve(root, path)
  const below = await hostSegmentsBelowRoot(root, target, hostPathStyle())
  if (below === undefined) return 'outside'
  if (below.length === 0) return 'root'
  const [canonicalRoot, canonical] = await Promise.all([
    canonicalHostPath(resolve(root), true),
    canonicalHostPath(target, follow),
  ])
  if (canonicalRoot === undefined || canonical === undefined) return 'outside'
  return segmentsBelow(canonicalRoot, canonical, hostPathStyle()) === undefined
    ? 'outside'
    : 'inside'
}

function textField(request: object, name: string): unknown {
  return Reflect.get(request, name)
}

function memberOf(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, name) : null
}

function filePathValues(
  request: object,
  effects: Readonly<{ path: FileEffect; target?: FileEffect }>,
): Array<Readonly<{ value: unknown; effect: FileEffect }>> {
  const values: Array<Readonly<{ value: unknown; effect: FileEffect }>> = []
  const path = textField(request, 'path')
  if (path !== undefined) values.push({ value: path, effect: effects.path })
  const target = textField(request, 'target')
  if (target !== undefined)
    values.push({ value: memberOf(target, 'path'), effect: effects.target ?? effects.path })
  const entries = textField(request, 'entries')
  if (entries !== undefined) {
    if (!Array.isArray(entries)) values.push({ value: null, effect: effects.path })
    else
      for (const entry of entries as unknown[])
        values.push({ value: memberOf(entry, 'path'), effect: effects.path })
  }
  return values
}

async function permits(
  scope: FilesScope,
  effect: FileEffect,
  value: unknown,
  follow: boolean,
): Promise<boolean> {
  if (typeof value !== 'string') return false
  const roots = scopeRoots(scope, effect)
  const base = roots === undefined ? value : await rootHolding(roots, value, follow)
  if (base === undefined || !isAbsolute(base)) return false
  const path = isAbsolute(value) ? value : resolve(base, value)
  return (await excludedOnHost(scope, effect, path, { style: hostPathStyle(), follow })) === 'free'
}

async function rootHolding(
  roots: readonly string[],
  value: string,
  follow: boolean,
): Promise<string | undefined> {
  for (const root of roots)
    if ((await placeAgainstRoot(root, value, follow)) !== 'outside') return root
  return undefined
}

const scopedOperation = (operation: string): operation is ScopedFileOperation =>
  Object.hasOwn(fileEffects, operation)

/** A command starts where it may write; a files request reads and writes by its operation; a close does neither. */
export async function confinedToScope(
  scope: FilesScope,
  facility: FacilityKey,
  operation: string,
  request: object,
): Promise<boolean> {
  const cwd = textField(request, 'cwd')
  if (cwd !== undefined && !(await permits(scope, 'write', cwd, true))) return false
  if (facility !== 'files') return true
  if (operation === 'close') {
    const path = textField(request, 'path')
    return (await permits(scope, 'read', path, false)) || permits(scope, 'write', path, false)
  }
  if (!scopedOperation(operation)) return false
  for (const { value, effect } of filePathValues(request, fileEffects[operation]))
    if (!(await permits(scope, effect, value, false))) return false
  return true
}

type NamingResult = Awaited<ReturnType<LocalToolRuntimeInput['environment']['naming']['name']>>

/** The token at a path, its parent, or its nearest ancestor below the root, which names one not there. */
async function nearestToken(
  root: string | undefined,
  path: string,
  role: 'object' | 'parent' | 'ancestor',
): Promise<NamingResult> {
  const top = async (at: string) =>
    root === undefined ? dirname(at) === at : (await placeAgainstRoot(root, at, false)) === 'root'
  const first = role === 'parent' || role === 'ancestor' ? dirname(path) : path
  let current = first
  for (;;) {
    try {
      return succeed(await hostObjectToken(current))
    } catch (error) {
      if ((role !== 'ancestor' && !missing(error)) || (await top(current)))
        return unavailable(
          'host-object-naming',
          `the ${current === first ? role : 'nearest ancestor'} of the path could not be named (${codeOf(error)})`,
        )
      current = dirname(current)
      if (root !== undefined && (await placeAgainstRoot(root, current, false)) === 'outside')
        return fail({ kind: 'denied', action: 'name-host-object' })
    }
  }
}

export async function nameUnder(
  scope: FilesScope | undefined,
  input: Readonly<{ path: string; role: 'object' | 'parent' | 'ancestor' }>,
): Promise<NamingResult> {
  for (const effect of ['read', 'write'] as const) {
    if (scope === undefined) continue
    const roots = scopeRoots(scope, effect)
    if (roots === undefined) {
      if (!isAbsolute(input.path)) continue
      return nearestToken(undefined, input.path, input.role)
    }
    const root = await rootHolding(roots, input.path, false)
    if (root === undefined) continue
    return nearestToken(root, resolve(root, input.path), input.role)
  }
  return fail({ kind: 'denied', action: 'name-host-object' })
}

export type ReleaseEnvironment = Readonly<{
  input: EnvironmentInput
  origins: ReadonlyMap<OriginRef, string>
}>

const NOTHING: FilesScope = Object.freeze({ read: [], write: [] })

/** The live origins of calls: the call each belongs to, and the directory it was let into; and what each call was pinned to. */
function createFences() {
  const origins = new Map<OriginRef, string>()
  const admitted = new Map<OriginRef, AdmittedDirectory>()
  const requests = new Map<OriginRef, SandboxedRequest>()
  const places = new Map<string, Readonly<{ pinned: PinnedPlace; works: boolean }>>()
  return {
    origins,
    pinned: (call: string): PinnedPlace | undefined => places.get(call)?.pinned,
    admitted: (origin: OriginRef): AdmittedDirectory | undefined => admitted.get(origin),
    requestOf: (origin: OriginRef): SandboxedRequest | undefined => requests.get(origin),
    scopeOf(origin: OriginRef): FilesScope | undefined {
      const within = admitted.get(origin)
      return within && pinnedFiles(within.directory)
    },
    admit(
      origin: OriginRef,
      request: SandboxedRequest,
      within: AdmittedDirectory | null,
      pinned: PinnedPlace,
    ): void {
      const call = callKeyOf(request.tenant, request.call)
      origins.set(origin, call)
      requests.set(origin, request)
      places.set(call, { pinned, works: within !== null })
      if (within !== null) admitted.set(origin, within)
    },
    /** The instances that call worked in. */
    settle(call: string): readonly InstanceId[] {
      const place = places.get(call)
      places.delete(call)
      for (const [origin, owner] of origins)
        if (owner === call) {
          origins.delete(origin)
          admitted.delete(origin)
          requests.delete(origin)
        }
      const instances = place?.works === true ? place.pinned.instances : []
      return instances.flatMap(({ instance }) => instanceId(instance) ?? [])
    },
  }
}

type Planned = Parameters<EnvironmentInput['plan']['binding']>[0]
const originOf = (request: Planned) =>
  originRef(`tool:${request.call}:${request.preparation.operation}`)
const offered = (layer: string, request: Planned): EnvironmentBinding[] => {
  if (layer === 'host_machine') return [{ kind: 'host_machine' }]
  return layer === 'stateless_sandbox'
    ? [{ kind: layer, scope: request.request.requesterScope, origin: originOf(request) }]
    : []
}

const CHANGED_SINCE =
  'where this call may run is not what it was released for: a setting changed since, or it was made another way. A new call is released for what holds now'

const NOTHING_TO_RUN = Object.freeze({
  allowedBindings: [{ kind: 'host_machine' as const }],
  facilities: [],
  isolation: [],
})

/** The layers the gate of this call releases to, worked out again from the request that was fixed: a setting changed since is not run on under the gate that released another. Null: no layer tells its calls apart. A tool that declares no environment runs nothing of its own anywhere: a release target it carries is that of the call it makes, checked where that call is placed. 'nothing': its tool refuses its arguments, so it was released to nowhere and runs nothing; the tool is the one to say what is wrong with them. */
async function placedLayers(
  { places, checkArguments }: Pick<ReleaseEnvironmentOptions, 'places' | 'checkArguments'>,
  planned: Planned,
): Promise<Outcome<readonly string[] | null | 'nothing', ToolFailure>> {
  const { tenant, request } = planned
  const { definition } = request.availability
  if (definition.declarations.environment === null) return succeed(null)
  const place = await places(tenant, definition.name)
  if ('failure' in place) return place
  const standing = standingAt(
    { definition, command: request.command, effectiveArguments: request.arguments.effective },
    place.ok,
  )
  if (
    standing === 'nowhere' ||
    releasesToHost(standing) !== (request.releaseTarget === HOST_RELEASE)
  ) {
    const read = await checkArguments(planned, request)
    if (read.kind === 'invalid') return succeed('nothing')
    return fail({ kind: 'invalid', field: 'environment', reason: CHANGED_SINCE })
  }
  return succeed(standing.layers)
}

const placementFacts: EnvironmentInput['plan']['facts'] = async placement => {
  const { binding, provider, requirement } = placement
  if (binding.kind === 'stateless_sandbox' && provider.name !== SANDBOX_PROVIDER)
    return succeed({
      system: provider.name,
      release: provider.version,
      architecture: 'restricted-js',
      facilities: requirement.facilities,
    })
  if (binding.kind !== 'host_machine' && provider.name !== SANDBOX_PROVIDER)
    return unavailable('execution-host', 'the placement is not the host machine')
  return succeed({
    system: process.platform,
    release: osRelease(),
    architecture: process.arch,
    facilities: requirement.facilities,
  })
}

type Fences = ReturnType<typeof createFences>
type Warn = ReleaseEnvironmentOptions['warn']

const unverified = (warn: Warn, where: string, diagnostic: string): void =>
  warn?.(`session work principal not verified for ${where}: ${diagnostic}`)
const requested = (operation: string, requestId: string) =>
  `${operation} request=${JSON.stringify(requestId)}`

function facilityGuard(
  identity: ReleaseToolIdentity,
  fences: Fences,
  warn: Warn,
): FacilityGuard<unknown> {
  return {
    async authorize(facility, operation, request) {
      const asked = requested(`${facility}.${operation}`, request.requestId)
      try {
        const caller = await identity.caller(request.access.principal, request.access.tenant)
        if (caller.kind === 'unavailable') {
          unverified(warn, `the facility guard of ${asked}`, caller.diagnostic)
          return 'unavailable'
        }
        const scope = fences.scopeOf(request.origin)
        if (caller.kind === 'denied' || scope === undefined) return 'notAuthorized'
        return (await confinedToScope(scope, facility, operation, request))
          ? 'authorized'
          : 'notAuthorized'
      } catch (error) {
        const thrown = error instanceof Error ? error.name : typeof error
        warn?.(`the facility guard of ${asked} threw (${thrown}); answered unavailable`)
        return 'unavailable'
      }
    },
  }
}

function hostNaming(
  identity: ReleaseToolIdentity,
  fences: Fences,
  warn: Warn,
): EnvironmentInput['naming'] {
  return {
    async name(input) {
      const asked = requested(`files.${input.operation}`, input.requestId)
      const caller = await identity.caller(input.principal, input.tenant)
      if (caller.kind === 'unavailable') {
        unverified(warn, `the host object naming of ${asked}`, caller.diagnostic)
        return unavailable('principalVerifier', caller.diagnostic)
      }
      const scope = caller.kind === 'denied' ? undefined : fences.scopeOf(input.origin)
      const named = await nameUnder(scope, input)
      if ('failure' in named && named.failure.kind === 'unavailable')
        warn?.(
          `the host object naming of ${asked} answered unavailable: ${named.failure.dependency}: ${named.failure.diagnostic}`,
        )
      return named
    },
  }
}

export function createReleaseEnvironment(
  holder: ToolRuntimeHolder,
  identity: ReleaseToolIdentity,
  options: ReleaseEnvironmentOptions,
): ReleaseEnvironment {
  const fences = createFences()
  const state: EnvironmentStateStore = createEnvironmentStateStore({
    store: lateStore(holder),
    mode: 'production',
    commitAttempts: options.commitAttempts,
  })

  const currentAccess = async (request: Preparation) => {
    const verdict = await identity.access.guard.qualify({
      principal: request.principal,
      tenant: request.tenant,
      call: request.call,
      action: 'write',
    })
    return verdict.kind === 'allowed'
      ? ('authorized' as const)
      : verdict.kind === 'denied'
        ? ('notAuthorized' as const)
        : ('unavailable' as const)
  }

  const ledgerViews = new Map<string, { call: string; view: ReturnType<typeof openLedgers> }>()
  function openLedgers(request: Preparation) {
    return (async () => {
      const input = {
        state,
        address: request.preparation,
        authorize: () => currentAccess(request),
      }
      const regular = await createEnvironmentResourceLedger(input)
      const retained = await createRetainedTerminalLedger({
        ...input,
        scope: request.request.requesterScope,
      })
      return { regular, retained }
    })()
  }
  const ledgers = (request: Preparation) => {
    const key = canonicalDigest([request.tenant, request.call, request.preparation.operation])
    const found = ledgerViews.get(key)
    if (found !== undefined) return found.view
    const view = openLedgers(request)
    const entry = { call: callKeyOf(request.tenant, request.call), view }
    ledgerViews.set(key, entry)
    view.catch(() => {
      if (ledgerViews.get(key) === entry) ledgerViews.delete(key)
    })
    return view
  }

  holder.settled.add(call => {
    for (const place of fences.settle(call)) options.settledIn?.(place)
    for (const [key, entry] of ledgerViews) if (entry.call === call) ledgerViews.delete(key)
  })
  holder.pinned = (tenant, call) => fences.pinned(callKeyOf(tenant, call))
  holder.residents.set('origins', () => fences.origins.size)
  holder.residents.set('ledgerViews', () => ledgerViews.size)

  const { requestOf } = fences
  const guard = {
    ...facilityGuard(identity, fences, options.warn),
    reach: reachingOf({ ...options, identity, requestOf }),
  }
  const naming = hostNaming(identity, fences, options.warn)

  /** One placement asks once: the same preparation that comes again works in what it was let into. */
  async function letInto(
    request: Preparation,
    origin: OriginRef,
  ): Promise<Outcome<AdmittedDirectory | null, ToolFailure>> {
    if (request.request.availability.definition.declarations.environment === null)
      return succeed(null)
    const before = fences.admitted(origin)
    return before === undefined ? admittedDirectory(options, request) : succeed(before)
  }

  const plan: EnvironmentInput['plan'] = {
    async requirement(request) {
      if (request.request.availability.definition.declarations.environment === null)
        return succeed(NOTHING_TO_RUN)
      const provider = options.schemaProvider()
      if (provider === null)
        return unavailable('tool-environments', 'the environment schema provider is not installed')
      const placed = await placedLayers(options, request)
      if ('failure' in placed) return placed
      if (placed.ok === 'nothing') return succeed(NOTHING_TO_RUN)
      const need = await readEnvironmentNeed(request.request.availability.definition, {
        provider,
        schema: environmentNeedSchemaRef,
      })
      if ('failure' in need) return need
      const layers = placed.ok ?? need.ok?.layers ?? []
      const allowedBindings = layers.flatMap(layer => offered(layer, request))
      if (need.ok === null || allowedBindings.length === 0)
        return fail({ kind: 'denied', action: 'host-machine-placement' })
      return succeed({
        allowedBindings,
        facilities: need.ok.facilities as readonly FacilityKey[],
        isolation: [
          ...(need.ok.isolation as readonly IsolationClaim[]),
          ...(placed.ok?.includes('stateless_sandbox') ? SANDBOX_CLAIMS : []),
        ],
      })
    },
    async binding(request) {
      if (!tenantCodec.encode(request.tenant).ok)
        return fail({ kind: 'denied', action: 'environment-binding' })
      const origin = originOf(request)
      const within = await letInto(request, origin)
      if ('failure' in within) return within
      const { directory } = request.request
      const touched = directory === undefined ? NOTHING : pinnedFiles(directory)
      const pinned = { instances: pinnedRoots(directory).instances, files: touched }
      fences.admit(origin, request, within.ok, pinned)
      const placed = await placedLayers(options, request)
      if ('failure' in placed) return placed
      const view = await ledgers(request)
      const scope = request.request.requesterScope
      return succeed({
        origin,
        scope,
        retention: { scope, ledger: view.retained, processes: view.retained },
        ...(within.ok === null ? {} : { admitted: within.ok }),
        ...(placed.ok !== 'nothing' &&
          placed.ok?.includes('stateless_sandbox') &&
          givenInSandbox(request.request, within.ok?.directory)),
      })
    },
    guard,
    ledger: async request => (await ledgers(request)).regular,
    facts: placementFacts,
  }

  const input: EnvironmentInput = {
    adoption: RELEASE_ENVIRONMENT_ADOPTION,
    naming,
    plan,
  }
  return Object.freeze({ input, origins: fences.origins })
}
