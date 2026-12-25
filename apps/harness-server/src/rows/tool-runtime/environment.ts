import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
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
  hostObjectToken,
  hostPathStyle,
  hostSegmentsBelowRoot,
} from '@omne-harness/execution-environment-host-local'
import { access, tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SchemaProvider } from '@omne-harness/schema-provider'
import { canonicalDigest } from '@omne-harness/tool'
import {
  pinnedFiles,
  type ToolCallDirectory,
  type ToolCallRoot,
  type ToolFailure,
} from '@omne-harness/tool-contract'
import { describedAdoption } from '@omne-harness/tool-contract/provider'
import {
  createEnvironmentResourceLedger,
  createEnvironmentStateStore,
  createRetainedTerminalLedger,
  type EnvironmentStateStore,
} from '@omne-harness/tool-host-local'
import type { LocalToolRuntimeInput } from '@omne-harness/tool-host-local/cordis'
import { environmentNeedSchemaRef } from '@omne-harness/execution-environment-contract'
import {
  instanceId,
  type InstanceId,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { readEnvironmentNeed } from '../tool-host/release-author.ts'
import type { ReleaseToolIdentity } from './access.ts'
import { callKeyOf, lateStore, type ToolRuntimeHolder } from './holder.ts'

type EnvironmentInput = LocalToolRuntimeInput['environment']
type Preparation = Parameters<EnvironmentInput['plan']['ledger']>[0]

export const RELEASE_ENVIRONMENT_ADOPTION = describedAdoption({
  owner: '@omne-harness/harness-server',
  name: 'host-machine-environment',
  revision: '1',
})

export type ReleaseEnvironmentOptions = Readonly<{
  /** The workspace owner now, asked before every placement of a call pinned to an instance. */
  workspaces(): Pick<WorkspaceInstances<unknown>, 'verify'> | undefined
  commitAttempts: number
  schemaProvider: () => SchemaProvider | null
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

async function canonicalPath(path: string, follow: boolean): Promise<string | undefined> {
  const rest: string[] = []
  let current = path
  if (!follow)
    try {
      if ((await lstat(current)).isSymbolicLink()) {
        rest.unshift(basename(current))
        current = dirname(current)
      }
    } catch (error) {
      if (!missing(error)) return undefined
    }
  for (;;)
    try {
      return join(await realpath(current), ...rest)
    } catch (error) {
      const up = dirname(current)
      if (!missing(error) || up === current) return undefined
      rest.unshift(basename(current))
      current = up
    }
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
    canonicalPath(resolve(root), true),
    canonicalPath(target, follow),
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
  if (roots === undefined) return isAbsolute(value)
  return (await rootHolding(roots, value, follow)) !== undefined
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

type Standing = Readonly<{ tenant: Preparation['tenant']; principal: Preparation['principal'] }>

async function mayWorkIn(
  workspaces: ReleaseEnvironmentOptions['workspaces'],
  { principal, tenant }: Standing,
  { workspace }: ToolCallRoot,
): Promise<Outcome<boolean, ToolFailure>> {
  if (workspace === null) return succeed(true)
  const instance = instanceId(workspace.instance)
  const owner = workspaces()
  if (owner === undefined || instance === null)
    return unavailable('workspace', 'the workspace of the call cannot be asked about')
  const at = { workspace: workspace.id, instance }
  const verified = await owner.verify(access(principal, tenant), at)
  switch (verified.kind) {
    case 'attachable':
      return succeed(verified.directory === workspace.root)
    case 'not-permitted':
      return succeed(false)
    case 'instance-unavailable':
      return unavailable('workspace', `the instance of the call is unavailable: ${verified.reason}`)
    case 'unavailable':
      return unavailable('workspace', 'the workspace owner could not verify the call')
  }
}

/** The directory a call is pinned to, after its tenant's standing under each of its roots is checked now. Null: it may not work under one of them any more, so nothing is inside its fence. */
export async function admittedDirectory(
  workspaces: ReleaseEnvironmentOptions['workspaces'],
  request: Standing & Readonly<{ request: Readonly<{ directory?: ToolCallDirectory }> }>,
): Promise<Outcome<ToolCallDirectory | null, ToolFailure>> {
  const pinned = request.request.directory
  if (pinned === undefined)
    return unavailable('working-directory', 'the request pins no working directory')
  for (const root of pinned.roots) {
    const standing = await mayWorkIn(workspaces, request, root)
    if ('failure' in standing) return standing
    if (!standing.ok) return succeed(null)
  }
  return succeed(pinned)
}

/** The files scope pinned with a call's directory. Null: no environment, fenced into nothing. */
async function fenceOf(
  workspaces: ReleaseEnvironmentOptions['workspaces'],
  request: Preparation,
): Promise<Outcome<FilesScope | null, ToolFailure>> {
  if (request.request.availability.definition.declarations.environment === null)
    return succeed(null)
  const directory = await admittedDirectory(workspaces, request)
  if ('failure' in directory) return directory
  return succeed(directory.ok === null ? null : pinnedFiles(directory.ok))
}

const placesOf = ({ request }: Preparation): readonly InstanceId[] => {
  const places = (request.directory?.roots ?? []).map(({ workspace }) =>
    instanceId(workspace?.instance),
  )
  return [...new Set(places)].filter(place => place !== null)
}

/** The live origins of calls: the call each belongs to, and the files scope it is fenced into. */
function createFences() {
  const origins = new Map<OriginRef, string>()
  const scopes = new Map<OriginRef, FilesScope>()
  const places = new Map<string, readonly InstanceId[]>()
  return {
    origins,
    scopeOf: (origin: OriginRef): FilesScope | undefined => scopes.get(origin),
    admit(
      origin: OriginRef,
      call: string,
      scope: FilesScope | null,
      within: readonly InstanceId[],
    ): void {
      origins.set(origin, call)
      if (scope === null) return
      scopes.set(origin, scope)
      places.set(call, within)
    },
    settle(call: string): readonly InstanceId[] {
      const within = places.get(call) ?? []
      places.delete(call)
      for (const [origin, owner] of origins)
        if (owner === call) {
          origins.delete(origin)
          scopes.delete(origin)
        }
      return within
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

const placementFacts: EnvironmentInput['plan']['facts'] = async placement => {
  const { binding, provider, requirement } = placement
  if (binding.kind === 'stateless_sandbox')
    return succeed({
      system: provider.name,
      release: provider.version,
      architecture: 'restricted-js',
      facilities: requirement.facilities,
    })
  if (binding.kind !== 'host_machine')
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
  holder.residents.set('origins', () => fences.origins.size)
  holder.residents.set('ledgerViews', () => ledgerViews.size)

  const guard = facilityGuard(identity, fences, options.warn)
  const naming = hostNaming(identity, fences, options.warn)

  const plan: EnvironmentInput['plan'] = {
    async requirement(request) {
      if (request.request.availability.definition.declarations.environment === null)
        return succeed({
          allowedBindings: [{ kind: 'host_machine' as const }],
          facilities: [],
          isolation: [],
        })
      const provider = options.schemaProvider()
      if (provider === null)
        return unavailable('tool-environments', 'the environment schema provider is not installed')
      const need = await readEnvironmentNeed(request.request.availability.definition, {
        provider,
        schema: environmentNeedSchemaRef,
      })
      if ('failure' in need) return need
      const allowedBindings = (need.ok?.layers ?? []).flatMap(layer => offered(layer, request))
      if (need.ok === null || allowedBindings.length === 0)
        return fail({ kind: 'denied', action: 'host-machine-placement' })
      return succeed({
        allowedBindings,
        facilities: need.ok.facilities as readonly FacilityKey[],
        isolation: need.ok.isolation as readonly IsolationClaim[],
      })
    },
    async binding(request) {
      if (!tenantCodec.encode(request.tenant).ok)
        return fail({ kind: 'denied', action: 'environment-binding' })
      const fence = await fenceOf(options.workspaces, request)
      if ('failure' in fence) return fence
      const origin = originOf(request)
      fences.admit(origin, callKeyOf(request.tenant, request.call), fence.ok, placesOf(request))
      const view = await ledgers(request)
      const scope = request.request.requesterScope
      return succeed({
        origin,
        scope,
        retention: { scope, ledger: view.retained, processes: view.retained },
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
