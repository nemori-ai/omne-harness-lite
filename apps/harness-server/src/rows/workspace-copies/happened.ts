import { access, workspaceCodec, type Access, type TenantId } from '@omne-harness/legal-identity'
import {
  instanceId,
  type CopyDetail,
  type FilesNamed,
  type InstanceId,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import { written, type Written } from './written.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
const CHECKED = 'The system ran it in the copy, with what the source had, and it passed.'

/** The end of a round: when it began, and the copies of which all is in their sources. */
export type RoundEnd = Readonly<{ sinceMs: number; landed: readonly InstanceId[] }>
type At = Readonly<{ tenant: TenantId; session: string }>
/** In the terms a tool call of a session is judged by, which has the same members. */
type HappenedSince = Written & Readonly<{ ref: string }>
export type SinceTheLast = (
  at: At,
) => Promise<Readonly<{ kind: 'read'; value: readonly HappenedSince[] }> | typeof UNAVAILABLE>

export type HappenedPorts = Readonly<{
  copies(): WorkspaceCopies<unknown> | undefined
  /** Null: no round of it is at its end. */
  endOf(session: string): RoundEnd | null
  asSession(tenant: TenantId, session: string): Promise<unknown>
  attached(at: At): Promise<readonly Readonly<{ workspace: string; instance: string }>[] | null>
}>

/** One for each file that is named, and one more for those that are not. */
const broughtIn = (ref: string, { count, first }: FilesNamed): readonly HappenedSince[] => [
  ...first.map((path, index) => ({
    ref: `${ref}/${String(index)}`,
    ...written(path, `${path} was brought in from the source`),
  })),
  ...(count > first.length
    ? [
        {
          ref: `${ref}/more`,
          ...written(null, `${String(count - first.length)} more files were brought in`),
        },
      ]
    : []),
]

/** What the end of a round did where the session works: the files it brought in, which the history does not tell before the session goes on, and the check that passed over the copy as it is. */
export function createHappened(ports: HappenedPorts): SinceTheLast {
  /** The check of the latest landing holds for the copy as it is while nothing came into it since. */
  async function checkOf(
    copies: WorkspaceCopies<unknown>,
    caller: Access<unknown>,
    { marks }: CopyDetail,
  ): Promise<readonly HappenedSince[]> {
    const latest = marks.findLast(({ kind }) => kind !== 'sent-back')
    if (latest?.kind !== 'landed') return []
    const told = await copies.landed.told(caller, latest.landing)
    if (told.kind !== 'read' || told.value.kind !== 'own') return []
    const { checked } = told.value
    if (checked.kind !== 'passed') return []
    const ref = `landing ${latest.landing}`
    return [{ ...written(null, CHECKED), ref, command: checked.command, exit: 0, writes: false }]
  }

  return async at => {
    const copies = ports.copies()
    const end = ports.endOf(at.session)
    if (copies === undefined || end === null) return { kind: 'read', value: [] }
    const attached = await ports.attached(at)
    const principal = await ports.asSession(at.tenant, at.session)
    if (attached === null || principal === null) return UNAVAILABLE
    const caller = access(principal, at.tenant)
    const files: HappenedSince[] = []
    const checks: HappenedSince[] = []
    for (const { workspace: text, instance: of } of attached) {
      const workspace = workspaceCodec.parse(text)
      const instance = instanceId(of)
      if (!workspace.ok || instance === null) continue
      const listed = await copies.list(caller, workspace.value)
      if (listed.kind === 'unavailable') return UNAVAILABLE
      if (listed.kind !== 'read') continue
      const copy = listed.copies.find(each => each.copy === instance && each.isOwn)
      if (copy === undefined) continue
      for (const [index, mark] of copy.marks.entries())
        if (mark.kind === 'took' && mark.atMs >= end.sinceMs)
          files.push(...broughtIn(`copy ${copy.copy}/${String(index)}`, mark.files))
      if (end.landed.includes(copy.copy)) checks.push(...(await checkOf(copies, caller, copy)))
    }
    return { kind: 'read', value: [...files, ...checks] }
  }
}
