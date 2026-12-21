import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { admitExternalRows, installationKit, type ExternalKit } from './external-rows.ts'
import type { ExternalRowSpec, RowSpec } from './loader.ts'
import type { LoadedRow } from './readiness.ts'
import type { DirectoryRow, RowId, ServiceName } from './types.ts'

/** A control request that adds an external row to the running process, or takes one away. */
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
  /** The official rows of this process, for the same admission a start judges by. */
  rows: readonly RowSpec[]
  offered: ReadonlyMap<ServiceName, string>
  /** The rows loaded in this process now, official and external: an id among them cannot be added. */
  loaded: () => readonly LoadedRow[]
  /** The external rows mounted now, in the order they came. */
  mounted: () => readonly LoadedRow[]
  /** Keeps a row this process mounted, so the stop disposes it with the rest; or lets one go. */
  keep: (row: LoadedRow) => void
  drop: (id: RowId) => void
  /** How long a new row has to come up before it is taken away again. */
  standWithinMs: number
  write: (record: Line & { kind: string }) => void
  kit?: ExternalKit
  /** How each external row of the start was judged, for the status. */
  judged?: readonly Readonly<{ id: RowId; kind: string; reason?: string; detail?: string }>[]
}>

/** One external row as the status tells it: how it was judged, and whether it runs now. */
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

/**
 * Answers the external requests of the control port, one at a time. An added row is judged by the
 * same admission as a start (packages/assembly/SPEC.md, 外部行), mounted at the root like the rows a
 * start mounts, and kept for the stop; one that does not come up within its time is taken away and
 * nothing else changes. A row this process did not mount at runtime can be taken away too.
 */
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
