import type { CategoryView } from '@omne-harness/assets'
import type { DrbId, DrbServices, TenantId as DrbTenantId } from '@omne-harness/drb-contract'
import type { Outcome } from '@omne-harness/operation-result'
import {
  judgeRunStart,
  runIdOf,
  selectedResource,
  type AdoptionEvidenceCommand,
  type SelectedResource,
  type SessionAccess,
  type SessionFailure,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { layoutsOf } from '@omne-harness/workspace-asset-source'
import type { InstanceId, SourceLayout, WorkspaceSources } from '@omne-harness/workspace-contract'
import { tenantText } from '../../entry/tenant-scope.ts'
import {
  memberKey,
  membersOf,
  type SelectedMember,
  type SelectedTurn,
  type SelectedTurns,
} from '../tenant-assets/selected-turns.ts'

export type RunSourcesPorts = Readonly<{
  readWork(
    access: SessionAccess<unknown>,
  ): Promise<Outcome<WorkSnapshot, SessionFailure>> | undefined
  sources(): WorkspaceSources<unknown> | undefined
  categories(): CategoryView | undefined
  drb(): Pick<DrbServices, 'selection'> | undefined
  turns: SelectedTurns
  report(reason: string): void
}>

type StartRun = Extract<AdoptionEvidenceCommand, { kind: 'startRun' }>

/** The key of the run this command starts, by the session's own rule; null when it starts none. */
function runKeyOf(snapshot: WorkSnapshot, command: StartRun): string | null {
  const judged = judgeRunStart(snapshot, command.input.entry)
  if (judged.kind !== 'eligible') return null
  const predecessor = snapshot.run.kind === 'terminal' ? snapshot.run.terminal.run : null
  return runIdOf(snapshot.session, judged.initial[0], predecessor)
}

function layoutsNow(ports: RunSourcesPorts, asker: string): readonly SourceLayout[] | undefined {
  const categories = ports.categories()
  if (categories === undefined) return undefined
  const contracts = categories
    .list(asker)
    .flatMap(item => categories.lookup(item.category, asker) ?? [])
  return layoutsOf(contracts)
}

type SelectedDrb = Extract<SelectedResource, { kind: 'drb' }>

const unreadable = (reason: string): SelectedTurn => ({ state: 'unreadable', reason })

async function adoptMembers(
  ports: RunSourcesPorts,
  access: SessionAccess<unknown>,
  members: readonly SelectedMember[],
  key: string,
): Promise<string | null> {
  const workspaces = members.flatMap(member => (member.kind === 'workspace' ? [member] : []))
  if (workspaces.length === 0) return null
  const sources = ports.sources()
  const layouts = layoutsNow(ports, tenantText(access.tenant))
  if (sources === undefined || layouts === undefined) return 'the workspace sources are absent'
  for (const { workspace, instance, key: source } of workspaces) {
    const input = { workspace, instance, key: memberKey(key, source), layouts }
    const adopted = await sources.adopt(access, input)
    // A tenant not let into one workspace reads nothing from it; that is known, not unknown.
    if (adopted.kind === 'unavailable')
      return `the workspace sources of ${source} answered unavailable`
  }
  return null
}

async function drbTurn(
  ports: RunSourcesPorts,
  access: SessionAccess<unknown>,
  selected: SelectedDrb,
  key: string,
): Promise<SelectedTurn> {
  const drb = ports.drb()
  if (drb === undefined) return unreadable('the DRB service is absent')
  const who = { tenant: tenantText(access.tenant) as DrbTenantId, principal: access.principal }
  const answer = await drb.selection.of(who, selected.drb as DrbId)
  if (answer.kind !== 'done') return unreadable(`the DRB selection answered ${answer.kind}`)
  const given = answer.value
  if (given.state === 'unusable') return { state: 'not-applicable', reason: given.reason }
  if (given.unread.length > 0) return unreadable('some members of the DRB cannot be read now')
  const members = membersOf(given.layer)
  if (typeof members === 'string') return unreadable(members)
  const failed = await adoptMembers(ports, access, members, key)
  if (failed !== null) return unreadable(failed)
  return { state: 'adopted', drb: selected.drb, revision: given.revision, members }
}

/** Once a turn: what a DRB gave it then is what it reads until the next turn. */
async function adoptDrb(
  ports: RunSourcesPorts,
  access: SessionAccess<unknown>,
  selected: SelectedDrb,
  key: string,
): Promise<string | null> {
  const tenant = tenantText(access.tenant)
  if (ports.turns.recall(tenant, key) !== undefined) return null
  const turn = await drbTurn(ports, access, selected, key).catch((cause: unknown) =>
    unreadable(`asking the DRB threw: ${String(cause)}`),
  )
  ports.turns.remember(tenant, key, turn)
  return turn.state === 'unreadable' ? turn.reason : null
}

export async function adoptWorkspace(
  ports: RunSourcesPorts,
  access: SessionAccess<unknown>,
  work: WorkSnapshot,
  key: string,
): Promise<string | null> {
  const selection = selectedResource(work)
  if (selection === null) return null
  if (selection.kind === 'drb') return adoptDrb(ports, access, selection, key)
  const sources = ports.sources()
  const layouts = layoutsNow(ports, tenantText(access.tenant))
  if (sources === undefined || layouts === undefined) return 'the workspace sources are absent'
  const adopted = await sources.adopt(access, {
    workspace: selection.workspace,
    instance: selection.attachment.instance as InstanceId,
    key,
    layouts,
  })
  return adopted.kind === 'adopted' ? null : `the workspace sources answered ${adopted.kind}`
}

async function adopt(
  ports: RunSourcesPorts,
  command: StartRun,
  access: SessionAccess<unknown>,
): Promise<Readonly<{ key: string | null; failed: string | null }>> {
  const read = await ports.readWork(access)
  if (read === undefined) return { key: null, failed: 'the session cannot be read' }
  if ('failure' in read)
    return { key: null, failed: `the session read answered ${read.failure.kind}` }
  const key = runKeyOf(read.ok, command)
  if (key === null) return { key, failed: null }
  return { key, failed: await adoptWorkspace(ports, access, read.ok, key) }
}

/** Adopts once for the run a command starts, and answers the key of that run; null when it starts none. */
export async function adoptForStartedRun(
  ports: RunSourcesPorts,
  command: StartRun,
  access: SessionAccess<unknown> | undefined,
): Promise<string | null> {
  if (access === undefined) return null
  try {
    const { key, failed } = await adopt(ports, command, access)
    if (failed !== null) ports.report(failed)
    return key
  } catch (cause) {
    ports.report(`adopting the workspace sources threw: ${String(cause)}`)
    return null
  }
}

// A failure is reported and leaves the run without a selected-resource layer; it never stands in the way of the start.
export async function adoptRunSources(
  ports: RunSourcesPorts,
  command: StartRun,
  access: SessionAccess<unknown> | undefined,
): Promise<void> {
  await adoptForStartedRun(ports, command, access)
}
