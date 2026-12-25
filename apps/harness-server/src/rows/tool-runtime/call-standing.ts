import type { Context } from '@deepseek-ai/cordis'
import type { FilesScope } from '@omne-harness/execution-environment-contract'
import { resourceRefSchema, type ResourceKinds } from '@omne-harness/drb-contract'
import { drbResourcesKey } from '@omne-harness/drb-cordis-contract/cordis'
import { access, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  pinnedFiles,
  pinnedRoots,
  type ToolCallDirectory,
  type ToolCallRoot,
  type ToolFailure,
} from '@omne-harness/tool-contract'
import type { AdmittedDirectory } from '@omne-harness/tool-contract/provider'
import { instanceId, type WorkspaceInstances } from '@omne-harness/workspace-contract'
import { workspaceInstancesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { drbTenantOf } from '../drb-session/targets.ts'
import { filesLeft, type AskedRoot } from './files-left.ts'

/** Who is asked, before every placement, whether the tenant of a call may still work in its roots. */
export type StandingSources = Readonly<{
  workspaces(): Pick<WorkspaceInstances<unknown>, 'verify'> | undefined
  kinds(): Pick<ResourceKinds, 'lookup'> | undefined
}>
export const standingSourcesOf = (ctx: Context): StandingSources => ({
  workspaces: () => ctx.get(workspaceInstancesKey, false),
  kinds: () => ctx.get(drbResourcesKey, false) as ResourceKinds | undefined,
})

type Caller = Readonly<{ tenant: TenantId; principal: unknown }>

type Verdict =
  | Readonly<{ kind: 'stands' }>
  | Readonly<{ kind: 'lost'; why: string }>
  | Readonly<{ kind: 'untold'; diagnostic: string }>

const STANDS: Verdict = Object.freeze({ kind: 'stands' })
const NOT_OPEN = 'it is not open to this session any more'
const MOVED = 'what was attached there is somewhere else now'
const lost = (why: string): Verdict => ({ kind: 'lost', why })
const untold = (diagnostic: string): Verdict => ({ kind: 'untold', diagnostic })
const NOT_ASKED = untold('the workspace of the call cannot be asked about')
/** As long as DRB itself gives a kind to answer. */
const KIND_ANSWERS_MS = 10_000

async function byWorkspace(
  { workspaces }: StandingSources,
  { principal, tenant }: Caller,
  { id, instance: named, root }: NonNullable<ToolCallRoot['workspace']>,
): Promise<Verdict> {
  const instance = instanceId(named)
  const owner = workspaces()
  if (owner === undefined || instance === null) return NOT_ASKED
  const verified = await owner.verify(access(principal, tenant), { workspace: id, instance })
  switch (verified.kind) {
    case 'attachable':
      return verified.directory === root ? STANDS : lost(MOVED)
    case 'not-permitted':
      return lost(NOT_OPEN)
    case 'instance-unavailable':
      return untold(`the instance of the call is unavailable: ${verified.reason}`)
    case 'unavailable':
      return untold('the workspace owner could not verify the call')
  }
}

function refOf(source: string) {
  try {
    return resourceRefSchema.safeParse(JSON.parse(source)).data
  } catch {
    return undefined
  }
}

async function byKind(
  { kinds }: StandingSources,
  { principal, tenant: at }: Caller,
  { path, source }: Readonly<{ path: string; source: string }>,
): Promise<Verdict> {
  const ref = refOf(source)
  const tenant = drbTenantOf(at)
  const found = ref && tenant && kinds()?.lookup(ref.kind, tenant)
  if (!ref || !tenant || found?.kind !== 'registered')
    return untold(`what is attached at ${path} cannot be asked about`)
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('it did not answer in time')), KIND_ANSWERS_MS)
  })
  try {
    const given = await Promise.race([found.resource.contributes(ref, { tenant, principal }), late])
    return given.roots.some(({ directory }) => directory === path) ? STANDS : lost(NOT_OPEN)
  } catch (error) {
    return untold(`what is attached at ${path} did not answer: ${String(error)}`)
  } finally {
    clearTimeout(timer)
  }
}

function verdictOn(
  sources: StandingSources,
  caller: Caller,
  { path, workspace, source }: ToolCallRoot,
): Verdict | Promise<Verdict> {
  if (workspace !== null) return byWorkspace(sources, caller, workspace)
  return source === undefined ? STANDS : byKind(sources, caller, { path, source })
}

/** Earlier versions wrote a call of a DRB down with what it may touch and not with what gave it that: whom to ask is not known. One that names no directory either was tied to nothing attached. */
function namesNone(pinned: ToolCallDirectory): boolean {
  const { read, write } = pinnedFiles(pinned)
  const names = (side: FilesScope['read']) => side !== undefined && side.length > 0
  return pinned.roots.length === 0 && pinned.files !== undefined && (names(read) || names(write))
}

const unavailable = (dependency: string, diagnostic: string) =>
  fail({ kind: 'unavailable' as const, dependency, diagnostic })
const askedOf = (root: ToolCallRoot, verdict: Verdict): AskedRoot => {
  switch (verdict.kind) {
    case 'stands':
      return { root }
    case 'lost':
      return { root, lost: verdict.why }
    case 'untold':
      return {
        root,
        lost: `whether this session may work there cannot be told now (${verdict.diagnostic})`,
      }
  }
}

/** The directory a call is pinned to, once each of its roots is asked about now: it touches nothing in one where its tenant may not work any more, or may not be told to. Unavailable when none is left and one could not be told. */
export async function admittedDirectory(
  sources: StandingSources,
  {
    principal,
    tenant,
    request,
  }: Caller & Readonly<{ request: Readonly<{ directory?: ToolCallDirectory }> }>,
): Promise<Outcome<AdmittedDirectory, ToolFailure>> {
  const pinned = request.directory
  if (pinned === undefined)
    return unavailable('working-directory', 'the request pins no working directory')
  const read = pinnedRoots(pinned)
  if (read.kind === 'not-read')
    return unavailable(
      'working-directory',
      'the request pins its working directory in a form that is not read',
    )
  if (namesNone(pinned))
    return unavailable('workspace', 'the call does not say what its directories were attached from')
  const verdicts = await Promise.all(
    read.roots.map(root => verdictOn(sources, { principal, tenant }, root)),
  )
  const standing = read.roots.filter((_, at) => verdicts[at]?.kind === 'stands')
  const none = verdicts.find(verdict => verdict.kind === 'untold')
  if (standing.length === 0 && none !== undefined) return unavailable('workspace', none.diagnostic)
  if (standing.length === read.roots.length) return succeed({ directory: pinned, standing })
  const asked = read.roots.map((root, at) => askedOf(root, verdicts[at] ?? NOT_ASKED))
  return succeed({
    directory: { ...pinned, files: filesLeft(pinnedFiles(pinned), asked) },
    standing,
  })
}
