import type { Context } from '@deepseek-ai/cordis'
import { withinScope } from '@omne-harness/execution-environment-contract'
import { hostPathStyle } from '@omne-harness/execution-environment-host-local'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type {
  AttachedNow,
  HeldReading,
  HeldWorkingDirectory,
  ResourceSelections,
} from '@omne-harness/session-access'
import type { WorkingDirectory } from '@omne-harness/session-adapters'
import {
  writtenAttached,
  selectedResource,
  type NothingSelected,
  type SelectedResource,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { heldBy, whyUnwritable } from '../drb-session/held.ts'
import { drbAttached, type AttachedReading } from '../drb-session/targets.ts'
import {
  sessionWorkingDirectoryKey,
  type SessionWorkingDirectory,
} from '../session-ad03/working-directory.ts'
import { nameOfDirectory } from './workspace-targets.ts'

/** The working directory block in the words of a session's selection. */
export function heldOf(value: WorkingDirectory): HeldWorkingDirectory {
  if (value.state === 'unusable') return { state: 'unusable', reason: value.reason }
  if (value.state !== 'drb') return { state: value.state, directory: value.directory }
  const roots = value.places.flatMap(place =>
    place.state === 'usable' ? [{ member: place.member, directory: place.directory }] : [],
  )
  const main = value.places.find(place => place.main)
  const reason = main !== undefined && 'reason' in main ? main.reason : null
  return { state: 'drb', directory: value.directory ?? null, roots, reason }
}

export type SelectionPorts = Readonly<{
  readWork: ReturnType<typeof sessionWorkReaderOf>
  directories: () => Pick<SessionWorkingDirectory, 'inForce'> | undefined
  drbAttached: (access: Access, drb: string) => Promise<AttachedReading | undefined>
}>
type Access = Pick<Parameters<ResourceSelections['read']>[0], 'principal' | 'tenant'>

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' as const })
const UNREAD = Object.freeze({ state: 'unread', reason: 'no-answer' } as const)

function attachedDirectly(
  { workspace, attachment }: Extract<SelectedResource, { kind: 'workspace' }>,
  held: Exclude<HeldWorkingDirectory, { state: 'drb' }>,
  work: WorkSnapshot,
): AttachedNow {
  const text = workspaceCodec.encode(workspace)
  if (!text.ok) throw new TypeError('the selected workspace is not a minted workspace')
  const { instance } = attachment
  const gives = 'reason' in held ? null : held.directory
  const name =
    writtenAttached(work)?.[0]?.name ?? (gives === null ? instance : nameOfDirectory(gives))
  return {
    workspace: { workspace: text.value, instance, name, writable: true },
    standing:
      'reason' in held
        ? { state: held.state, reason: held.reason }
        : { state: 'usable', directory: held.directory },
  }
}

const heldReadings = ({ readonlyMarks = [] }: WorkingDirectory): readonly HeldReading[] =>
  heldBy(readonlyMarks, []).map(({ mark, name, directories, attached }) => ({
    mark,
    name,
    directories,
    attached,
  }))

function keptFromWriting(value: WorkingDirectory) {
  const { readonlyMarks = [] } = value
  const unwritable = whyUnwritable(readonlyMarks, 'drb' in value ? value.drb : null)
  return { held: heldReadings(value), ...(unwritable === undefined ? {} : { unwritable }) }
}

/** What a DRB that cannot be used had attached is known only as the session last wrote it down. */
async function attachedNow(
  ports: Pick<SelectionPorts, 'drbAttached'>,
  access: Access,
  work: WorkSnapshot,
  selection: SelectedResource | NothingSelected,
  held: HeldWorkingDirectory,
): Promise<AttachedReading | undefined> {
  if (selection.kind === 'none') return { attached: [] }
  if (selection.kind === 'workspace')
    return held.state === 'drb'
      ? undefined
      : { attached: [attachedDirectly(selection, held, work)] }
  if (held.state !== 'unusable') return ports.drbAttached(access, selection.drb)
  const { reason } = held
  const attached = writtenAttached(work)?.map(workspace => ({
    workspace,
    standing: { state: 'unusable', reason } as const,
  }))
  return attached === undefined ? {} : { attached }
}

/** Whether each may be written is what the step may do in it, whatever its marks say. */
function writtenIn(value: WorkingDirectory, reading: AttachedReading): AttachedReading {
  if (value.state === 'unusable' || reading.attached === undefined) return reading
  const attached = reading.attached.map((each): AttachedNow => {
    if (each.standing.state !== 'usable') return each
    const { directory } = each.standing
    const writable = withinScope(value.files, 'write', directory, hostPathStyle())
    return { ...each, workspace: { ...each.workspace, writable } }
  })
  return { ...reading, attached }
}

/** The selection a session's work shows, with the directory a step beginning now would verify. */
export function selectionsOf(ports: SelectionPorts): ResourceSelections {
  return {
    async read(access) {
      const directories = ports.directories()
      const work = await ports.readWork(access)
      if (work === undefined || directories === undefined) return UNAVAILABLE
      if ('failure' in work) return { kind: 'refused', failure: work.failure }
      const { principal, tenant } = access
      const selection = selectedResource(work.ok)
      const held = await directories.inForce({ principal, tenant, snapshot: work.ok })
      if ('unavailable' in held && selection.kind !== 'drb') return UNAVAILABLE
      const directory = 'unavailable' in held ? UNREAD : heldOf(held)
      const attached = await attachedNow(ports, access, work.ok, selection, directory)
      if (attached === undefined) return UNAVAILABLE
      return {
        kind: 'read',
        selection,
        directory,
        ...('unavailable' in held ? attached : writtenIn(held, attached)),
        ...('unavailable' in held ? {} : keptFromWriting(held)),
        revision: String(work.ok.revision),
      }
    },
  }
}

// Session lets the access plugin's intake face read the model but not the work, so the work is
// read here as the coordinator reads it, for the login the access plugin admitted.
export function resourceSelections(ctx: Context): ResourceSelections {
  return selectionsOf({
    readWork: sessionWorkReaderOf(ctx),
    directories: () => ctx.get(sessionWorkingDirectoryKey),
    drbAttached: ({ principal, tenant }, drb) => drbAttached(ctx, { principal, tenant, drb }),
  })
}
