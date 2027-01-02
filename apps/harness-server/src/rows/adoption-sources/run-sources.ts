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
import type { InstanceId, WorkspaceSources } from '@omne-harness/workspace-contract'
import { tenantText } from '../../entry/tenant-scope.ts'
import {
  adoptMembers,
  layoutsNow,
  membersOf,
  selectionKey,
} from '../tenant-assets/selected-turns.ts'
import { selectedNow, type TurnScope } from '../tenant-assets/turn.ts'

export type RunSourcesPorts = Readonly<{
  readWork(
    access: SessionAccess<unknown>,
  ): Promise<Outcome<WorkSnapshot, SessionFailure>> | undefined
  sources(): WorkspaceSources<unknown> | undefined
  categories(): CategoryView | undefined
  drb(): Pick<DrbServices, 'selection'> | undefined
  report(reason: string): void
  /** Brings this process's views of the tenant up with what other processes committed, before what is current is adopted. */
  caughtUp(tenant: string): Promise<void>
}>

type StartRun = Extract<AdoptionEvidenceCommand, { kind: 'startRun' }>

/** The key of the run this command starts, by the session's own rule; null when it starts none. */
function runKeyOf(snapshot: WorkSnapshot, command: StartRun): string | null {
  const judged = judgeRunStart(snapshot, command.input.entry)
  if (judged.kind !== 'eligible') return null
  const predecessor = snapshot.run.kind === 'terminal' ? snapshot.run.terminal.run : null
  return runIdOf(snapshot.session, judged.initial[0], predecessor)
}

type SelectedDrb = Extract<SelectedResource, { kind: 'drb' }>

/** Why the layer is not there or lacks a part, or null. The DRB records what it gave under the key once; each workspace it gave is adopted under its own key, again harmlessly. */
async function adoptDrb(
  ports: RunSourcesPorts,
  access: SessionAccess<unknown>,
  selected: SelectedDrb,
  key: string,
  revision: string,
): Promise<string | null> {
  const drb = ports.drb()
  if (drb === undefined) return 'the DRB service is absent'
  const who = { tenant: tenantText(access.tenant) as DrbTenantId, principal: access.principal }
  const recorded = selectionKey(key, revision)
  const answer = await drb.selection.adopt(who, selected.drb as DrbId, recorded)
  if (answer.kind === 'refused') return `the DRB refused the adoption: ${answer.refusal.reason}`
  if (answer.kind === 'basis-unavailable')
    return `the DRB cannot give its sources: ${answer.reason}`
  if (answer.kind !== 'done') return `the DRB selection answered ${answer.kind}`
  if (answer.value.state === 'unusable') return null
  const { layer, lacking } = answer.value
  const members = membersOf(layer)
  if (typeof members === 'string') return members
  const adopted = await adoptMembers(ports, access, members, key)
  if (adopted.kind === 'failed') return adopted.reason
  const without = [
    ...lacking.map(({ name, reason }) => `${name} (${reason})`),
    ...adopted.lacking.map(source => `${source} (its sources could not be read)`),
  ]
  return without.length === 0 ? null : `these gave nothing: ${without.join('; ')}`
}

export async function adoptWorkspace(
  ports: RunSourcesPorts,
  access: SessionAccess<unknown>,
  work: WorkSnapshot,
  key: string,
): Promise<string | null> {
  const selection = selectedResource(work)
  if (selection.kind === 'none') return null
  if (selection.kind === 'drb')
    return adoptDrb(ports, access, selection, key, work.revisions.workspace)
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
): Promise<Readonly<{ turn: TurnScope | null; failed: string | null }>> {
  const read = await ports.readWork(access)
  if (read === undefined) return { turn: null, failed: 'the session cannot be read' }
  if ('failure' in read)
    return { turn: null, failed: `the session read answered ${read.failure.kind}` }
  const key = runKeyOf(read.ok, command)
  if (key === null) return { turn: null, failed: null }
  const failed = await adoptWorkspace(ports, access, read.ok, key)
  return { turn: { key, selected: selectedNow(read.ok) }, failed }
}

/** Adopts once for the run a command starts, and answers what that run reads its layer by; null when it starts none. */
export async function adoptForStartedRun(
  ports: RunSourcesPorts,
  command: StartRun,
  access: SessionAccess<unknown> | undefined,
): Promise<TurnScope | null> {
  if (access === undefined) return null
  try {
    const { turn, failed } = await adopt(ports, command, access)
    if (failed !== null) ports.report(failed)
    return turn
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
