import { access, workspaceCodec, type Access, type TenantId } from '@omne-harness/legal-identity'
import {
  instanceId,
  type CopyDetail,
  type FilesNamed,
  type InstanceAt,
  type LandingTold,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'

const LANDINGS_LOOKED_AT = 100
const UNAVAILABLE = { kind: 'unavailable' } as const

/** One thing that happened, in the terms a tool call of a session is judged by. `exit`: a command that was run ended so. */
export type HappenedBeside = Readonly<{
  ref: string
  atMs: number
  tool: string
  command: string | null
  path: string | null
  exit: number | null
  writes: boolean
  output: string
}>
type At = Readonly<{ tenant: TenantId; session: string }>
type Read = Readonly<{ kind: 'read'; value: readonly HappenedBeside[] }> | typeof UNAVAILABLE
export type Happened = (at: At) => Promise<Read>

export type HappenedPorts = Readonly<{
  copies(): WorkspaceCopies<unknown> | undefined
  asSession(tenant: TenantId, session: string): Promise<unknown>
  attached(at: At): Promise<readonly Readonly<{ workspace: string; instance: string }>[] | null>
}>

const NO_CALL = { tool: 'by the system', command: null, exit: null } as const
/** One for each file that is named, and one more for those that are not. */
const written = (
  ref: string,
  atMs: number,
  { count, first }: FilesNamed,
  what: string,
): readonly HappenedBeside[] => [
  ...first.map((path, index) => ({
    ...NO_CALL,
    ref: `${ref}/${String(index)}`,
    atMs,
    path,
    writes: true,
    output: `${path} ${what}`,
  })),
  ...(count > first.length
    ? [
        {
          ...NO_CALL,
          ref: `${ref}/more`,
          atMs,
          path: null,
          writes: true,
          output: `${String(count - first.length)} more files: ${what}`,
        },
      ]
    : []),
]

const inSource = (landing: LandingTold): readonly HappenedBeside[] => {
  const { standing, files, atMs } = landing
  const ref = `landing ${landing.landing}`
  return [
    ...written(ref, atMs, files, 'was written by work that landed'),
    ...(standing.kind === 'out'
      ? written(`${ref} undone`, standing.atMs, files, 'was put back: what had landed was undone')
      : []),
  ]
}

/** What a judging of a session is to know beside its calls: the files others changed where it works, and the check the system ran there. */
export function createHappened(ports: HappenedPorts): Happened {
  async function inCopy(
    copies: WorkspaceCopies<unknown>,
    caller: Access<unknown>,
    { copy, marks }: CopyDetail,
  ): Promise<readonly HappenedBeside[]> {
    const all: HappenedBeside[] = []
    for (const [index, mark] of marks.entries()) {
      const ref = `copy ${copy}/${String(index)}`
      if (mark.kind === 'took')
        all.push(...written(ref, mark.atMs, mark.files, 'was brought in from the source'))
      if (mark.kind !== 'landed') continue
      const told = await copies.landed.told(caller, mark.landing)
      if (told.kind !== 'read' || told.value.kind !== 'own') continue
      const { checked } = told.value
      if (checked.kind !== 'passed') continue
      const { command } = checked
      const output = 'The system ran it in the copy, with what the source had, and it passed.'
      const ran = { tool: 'by the system', path: null, exit: 0, writes: false, output }
      all.push({ ...ran, ref, atMs: mark.atMs, command })
    }
    return all
  }

  return async at => {
    const copies = ports.copies()
    if (copies === undefined) return { kind: 'read', value: [] }
    const attached = await ports.attached(at)
    const principal = await ports.asSession(at.tenant, at.session)
    if (attached === null || principal === null) return UNAVAILABLE
    const caller = access(principal, at.tenant)
    const all: HappenedBeside[] = []
    for (const { workspace: text, instance: of } of attached) {
      const workspace = workspaceCodec.parse(text)
      const instance = instanceId(of)
      if (!workspace.ok || instance === null) continue
      const listed = await copies.list(caller, workspace.value)
      if (listed.kind === 'unavailable') return UNAVAILABLE
      if (listed.kind !== 'read') continue
      const copy = listed.copies.find(each => each.copy === instance && each.isOwn)
      if (copy !== undefined) {
        all.push(...(await inCopy(copies, caller, copy)))
        continue
      }
      const source: InstanceAt = { workspace: workspace.value, instance }
      const asked = { before: null, limit: LANDINGS_LOOKED_AT }
      const landings = await copies.landed.list(caller, source, asked)
      if (landings.kind === 'unavailable') return UNAVAILABLE
      if (landings.kind === 'read') all.push(...landings.landings.flatMap(inSource))
    }
    return { kind: 'read', value: all }
  }
}
