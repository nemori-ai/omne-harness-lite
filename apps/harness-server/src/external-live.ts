import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { admitExternalRows, installationKit, type ExternalKit } from './external-rows.ts'
import type { ExternalRowSpec, RowSpec } from './loader.ts'
import type { LoadedRow } from './readiness.ts'
import type { ExternalStart } from './external-rows.ts'
import {
  isDirectoryRow,
  type DirectoryRow,
  type Role,
  type RowId,
  type ServiceName,
  type TreeRow,
} from './types.ts'

export const externalRequest = z.discriminatedUnion('action', [
  z.strictObject({
    op: z.literal('external'),
    action: z.literal('add'),
    id: z.string().min(1),
    directory: z.string().min(1),
    config: z.json(),
    /** The services the row may need: one that needs another is refused. Absent: any the admission allows. */
    allowed: z.array(z.string()).optional(),
  }),
  z.strictObject({ op: z.literal('external'), action: z.literal('remove'), id: z.string().min(1) }),
])

export type ExternalRequest = z.infer<typeof externalRequest>

export const isExternalRequest = (asking: unknown): boolean =>
  typeof asking === 'object' && asking !== null && Reflect.get(asking, 'op') === 'external'

export type ExternalsInput = Readonly<{
  root: Context
  rows: readonly RowSpec[]
  offered: ReadonlyMap<ServiceName, string>
  loaded: () => readonly LoadedRow[]
  mounted: () => readonly LoadedRow[]
  keep: (row: LoadedRow) => void
  drop: (id: RowId) => void
  standWithinMs: number
  write: (record: Line & { kind: string }) => void
  kit?: ExternalKit
  judged?: readonly Readonly<{ id: RowId; kind: string; reason?: string; detail?: string }>[]
}>

export type ExternalStanding = Readonly<{
  id: string
  admission: string
  state: 'active' | 'not-active'
  reason?: string
  detail?: string
  live?: true
}>

type Line = Readonly<Record<string, unknown>>

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** An added row is judged by the admission of a start (assembly SPEC 外部行) and taken away if it does not come up. */
export function createExternals(input: ExternalsInput) {
  let busy = false
  const refuse = (tell: (line: Line) => void, reason: string, detail: string): void =>
    tell({ kind: 'result', outcome: 'refused', reason, detail })

  async function add(
    request: Extract<ExternalRequest, { action: 'add' }>,
    tell: (line: Line) => void,
  ) {
    const id = request.id as RowId
    if (input.loaded().some(row => row.id === id))
      return refuse(tell, 'exists', `row "${id}" is already loaded`)
    const row: DirectoryRow = {
      id,
      directory: request.directory,
      config: request.config,
      source: 'operator',
    }
    const present = input.mounted().map(
      (each): RowSpec =>
        ({
          row: { id: each.id, plugin: 'external', config: {}, source: 'operator' },
          manifest: each.manifest,
        }) as unknown as RowSpec,
    )
    const [admission] = await admitExternalRows(
      [row],
      [...input.rows, ...present],
      input.offered,
      input.kit ?? installationKit,
    )
    if (admission === undefined || admission.kind === 'refused') {
      input.write({
        kind: 'external-row',
        id,
        admission: 'refused',
        ...(admission ? { reason: admission.reason, detail: admission.detail } : {}),
        live: true,
      })
      return refuse(tell, admission?.reason ?? 'failed', admission?.detail ?? 'not judged')
    }
    const beyond = Object.keys(admission.declaration.requires).filter(
      name => request.allowed !== undefined && !request.allowed.includes(name),
    )
    if (beyond.length > 0) {
      const detail = `it needs ${beyond.join(', ')}, which it did not say it needs`
      input.write({
        kind: 'external-row',
        id,
        admission: 'refused',
        reason: 'undeclared-requires',
        detail,
        live: true,
      })
      return refuse(tell, 'undeclared-requires', detail)
    }
    const spec: ExternalRowSpec = {
      id,
      config: request.config,
      manifest: {
        provides: admission.declaration.provides,
        injects: Object.keys(admission.declaration.requires),
        phase: null,
        sameProviderGroup: null,
      },
      plugin: admission.plugin,
    }
    const fiber = input.root.plugin(spec.plugin, spec.config)
    const entry: LoadedRow = { id, ctx: input.root, fiber, manifest: spec.manifest, visible: [] }
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>(resolve => {
      timer = setTimeout(() => resolve('late'), input.standWithinMs)
    })
    const stood = await Promise.race([
      fiber.then(
        () => 'up' as const,
        (error: unknown) => error,
      ),
      late,
    ])
    clearTimeout(timer)
    if (stood !== 'up') {
      await Promise.resolve(fiber.dispose()).catch(() => undefined)
      const detail =
        stood === 'late' ? `not up within ${String(input.standWithinMs)} ms` : messageOf(stood)
      input.write({
        kind: 'external-row',
        id,
        admission: 'admitted',
        state: 'failed',
        detail,
        live: true,
      })
      return refuse(tell, 'failed', detail)
    }
    input.keep(entry)
    input.write({ kind: 'external-row', id, admission: 'admitted', state: 'active', live: true })
    tell({ kind: 'result', outcome: 'added', id })
  }

  async function remove(
    request: Extract<ExternalRequest, { action: 'remove' }>,
    tell: (line: Line) => void,
  ) {
    const id = request.id as RowId
    const entry = input.mounted().find(row => row.id === id)
    if (entry === undefined)
      return refuse(tell, 'unknown-row', `no external row "${id}" is mounted`)
    await Promise.resolve(entry.fiber.dispose()).catch(() => undefined)
    input.drop(id)
    input.write({ kind: 'external-row', id, state: 'removed', live: true })
    tell({ kind: 'result', outcome: 'removed', id })
  }

  const status = (): ExternalStanding[] => {
    const running = new Set(input.mounted().map(row => row.id as string))
    const judged = input.judged ?? []
    const atStart = judged.map((each): ExternalStanding => ({
      id: each.id,
      admission: each.kind,
      state: running.has(each.id) ? 'active' : 'not-active',
      ...(each.reason === undefined ? {} : { reason: each.reason }),
      ...(each.detail === undefined ? {} : { detail: each.detail }),
    }))
    const named = new Set(judged.map(each => each.id as string))
    const added = [...running]
      .filter(id => !named.has(id))
      .map((id): ExternalStanding => ({ id, admission: 'admitted', state: 'active', live: true }))
    return [...atStart, ...added]
  }

  const answer = async (asking: unknown, tell: (line: Line) => void): Promise<void> => {
    const parsed = externalRequest.safeParse(asking)
    if (!parsed.success)
      return refuse(
        tell,
        'bad-request',
        parsed.error.issues[0]?.message ?? 'not an external request',
      )
    if (busy) return refuse(tell, 'busy', 'another external request is in flight')
    busy = true
    try {
      if (parsed.data.action === 'add') await add(parsed.data, tell)
      else await remove(parsed.data, tell)
    } finally {
      busy = false
    }
  }
  return Object.assign(answer, { status })
}

/** The rows a process of this role runs: an external row in the roles it names, the worker when it names none. */
export const externalRowsOf = (
  rows: readonly TreeRow[],
  role: Role | undefined,
): readonly TreeRow[] =>
  rows.filter(
    row => !isDirectoryRow(row) || role === undefined || (row.roles ?? ['worker']).includes(role),
  )

export type Externals = ReturnType<typeof createExternals> | undefined

type Held = Readonly<{ get: () => readonly LoadedRow[]; set: (next: readonly LoadedRow[]) => void }>

export function externalsFor(
  role: Role | undefined,
  standWithinMs: number,
  input: Pick<ExternalsInput, 'root' | 'rows' | 'offered' | 'write'> &
    Readonly<{ started: ExternalStart; loaded: () => readonly LoadedRow[]; held: Held }>,
): Externals {
  if (role === 'storage') return undefined
  const { started, loaded, held, ...rest } = input
  return createExternals({
    ...rest,
    standWithinMs,
    loaded: () => [...loaded(), ...held.get()],
    mounted: held.get,
    keep: row => held.set([...held.get(), row]),
    drop: id => held.set(held.get().filter(row => row.id !== id)),
    judged: started.admissions.map(each =>
      each.kind === 'refused'
        ? { id: each.id, kind: each.kind, reason: each.reason, detail: each.detail }
        : { id: each.id, kind: each.kind },
    ),
  })
}
