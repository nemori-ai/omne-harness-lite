import { z } from 'zod'
import { isolationSchema, landingSchema } from './copies.ts'
import { reportShapeSchema } from './shape.ts'

export const TEXT_CEILING = 200_000

export const tenantIdSchema = z.string().min(1).max(400).brand<'DispatchTenantId'>()
export type TenantId = z.infer<typeof tenantIdSchema>

/** The identity of a session as the session directory gives it: one for the whole of its work. This group does not look inside. */
export const sessionRefSchema = z.string().min(1).max(200).brand<'DispatchSessionRef'>()
export type SessionRef = z.infer<typeof sessionRefSchema>

export const dispatchIdSchema = z
  .string()
  .regex(/^dsp_[0-9a-f]{64}$/)
  .brand<'DispatchId'>()
export type DispatchId = z.infer<typeof dispatchIdSchema>

/** A UTC instant with millisecond precision. Two instants compare as strings. */
export const instantSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .brand<'DispatchInstant'>()
export type Instant = z.infer<typeof instantSchema>

export const DISPATCH_MODES = ['spawn', 'delegate', 'handoff', 'workflow'] as const
export const modeSchema = z.enum(DISPATCH_MODES)
export type DispatchMode = z.infer<typeof modeSchema>

export const DISPATCH_STATES = [
  'accepted',
  'started',
  'reported',
  'failed',
  'withdrawn',
  'handed-off',
] as const
export const stateSchema = z.enum(DISPATCH_STATES)
export type DispatchState = z.infer<typeof stateSchema>

const text = z.string().min(1).max(TEXT_CEILING)

const SHORT_NAME_WIDTH = 24
export const SHORT_NAME_SAYS = `${String(SHORT_NAME_WIDTH)} letters, or half as many Chinese characters`
const isNarrow = (each: string): boolean => each < '\u1100'
const widthOf = (name: string): number =>
  [...name].reduce((wide, each) => wide + (isNarrow(each) ? 1 : 2), 0)
export const shortNameSchema = z
  .string()
  .regex(/^\S(?:.*\S)?$/u, 'one line, with no space around it')
  .refine(name => widthOf(name) <= SHORT_NAME_WIDTH, {
    message: `at most ${SHORT_NAME_SAYS}`,
  })

/** The one report of a dispatch: what the dispatched agent handed back, or its final reply. */
export const reportSchema = z
  .strictObject({ text, origin: z.enum(['report', 'final-reply']) })
  .readonly()
export type Report = z.infer<typeof reportSchema>

export const failureSchema = z
  .strictObject({
    cause: z.enum([
      'session-not-created',
      'copies-not-laid',
      'run-failed',
      'run-cancelled',
      'report-unfit',
    ]),
    detail: z.string().max(2000),
  })
  .readonly()
export type DispatchFailure = z.infer<typeof failureSchema>

/** Where the outcome of a dispatch went. Only a report has the input as its second place. */
export const deliverySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pending') }).readonly(),
  z.strictObject({ kind: z.literal('delivered'), to: z.enum(['result', 'input']) }).readonly(),
  z.strictObject({ kind: z.literal('undeliverable') }).readonly(),
  z.strictObject({ kind: z.literal('wait-closed') }).readonly(),
])
export type Delivery = z.infer<typeof deliverySchema>

export const loopNameSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u)
const evidence = z.string().min(1).max(400)

/** A gate as whoever judges releases names it, with one release target of it; without a target, the whole of it. */
export const gateRefSchema = z
  .strictObject({ capability: evidence, key: evidence, target: text.exactOptional() })
  .readonly()
export type GateRef = z.infer<typeof gateRefSchema>
export const dispatchLoopSchema = z.union([
  z
    .strictObject({
      name: loopNameSchema,
      basis: z
        .strictObject({ owner: evidence, record: evidence, revision: evidence, digest: evidence })
        .readonly(),
    })
    .readonly(),
  z
    .strictObject({
      graph: z.json(),
      definition: z.strictObject({ name: loopNameSchema, version: evidence }).readonly().optional(),
    })
    .readonly(),
])
export type DispatchLoop = z.infer<typeof dispatchLoopSchema>
export type NamedLoop = Extract<DispatchLoop, { name: string }>
export type LoopGraph = Extract<DispatchLoop, { graph: unknown }>['graph']

type Defined = Readonly<{ name: string }>

export function dispatchLoopKey(
  loop:
    | Readonly<{ name: string }>
    | Readonly<{ graph: LoopGraph; definition?: Defined | undefined }>
    | Readonly<{ definition: Defined }>
    | null,
): string | null {
  if (loop === null) return null
  if ('name' in loop) return `name:${loop.name}`
  if (loop.definition !== undefined) return `definition:${loop.definition.name}`
  return 'graph' in loop ? `graph:${JSON.stringify(loop.graph)}` : null
}

export const REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export const effortSchema = z.enum(REASONING_EFFORTS)
export type ReasoningEffort = z.infer<typeof effortSchema>

export const modelSelectionSchema = z
  .strictObject({
    name: z.string().min(1).max(200),
    reasoningEffort: effortSchema.exactOptional(),
    basis: z
      .strictObject({ owner: evidence, record: evidence, revision: evidence, digest: evidence })
      .readonly(),
  })
  .readonly()
export type ModelSelection = z.infer<typeof modelSelectionSchema>

export const noticeSchema = z.enum(['pending', 'taken', 'refused'])
export type Notice = z.infer<typeof noticeSchema>

export const stopSchema = z.enum(['not-needed', 'requested', 'confirmed'])
export type Stop = z.infer<typeof stopSchema>

export const interrupterSchema = z.enum([
  'dispatcher',
  'call-stopped',
  'dispatcher-archived',
  'carrier',
])
export type Interrupter = z.infer<typeof interrupterSchema>

const nodeNames = z.array(z.string().min(1).max(400)).readonly()
export const interruptedSchema = z
  .strictObject({
    by: interrupterSchema,
    nodes: z.strictObject({ done: nodeNames, stopped: nodeNames }).readonly().nullable(),
  })
  .readonly()
export type Interrupted = z.infer<typeof interruptedSchema>
export type InterruptedNodes = NonNullable<Interrupted['nodes']>

export const dispatchSchema = z
  .strictObject({
    id: dispatchIdSchema,
    tenant: tenantIdSchema,
    dispatcher: sessionRefSchema,
    /** The reference of the dispatching call, as its host names it. The wait is found by it. */
    call: z.string().min(1).max(400),
    mode: modeSchema,
    agent: z.string().min(1).max(200),
    name: shortNameSchema.nullable().default(null),
    instruction: text,
    expectation: z.string().max(4000).nullable(),
    shape: reportShapeSchema.nullable().default(null),
    /** The moment of the dispatcher's conversation a spawn copies, as the owner of the copy names it. */
    context: z.string().min(1).max(400).nullable(),
    place: text.nullable().default(null),
    isolation: isolationSchema.nullable().default(null),
    /** What its session may do on the permission of the dispatcher, for as long as the dispatcher may itself. */
    allow: z.array(gateRefSchema).readonly().default([]),
    session: sessionRefSchema,
    state: stateSchema,
    report: reportSchema.nullable(),
    failure: failureSchema.nullable(),
    landing: landingSchema.nullable().default(null),
    stop: stopSchema.nullable(),
    delivery: deliverySchema.nullable(),
    notice: noticeSchema.nullable().default(null),
    loop: dispatchLoopSchema.nullable().default(null),
    model: modelSelectionSchema.nullable().default(null),
    interrupted: interruptedSchema.nullable().default(null),
    acceptedAt: instantSchema,
    changedAt: instantSchema,
  })
  .readonly()
export type Dispatch = z.infer<typeof dispatchSchema>

export const OPEN_STATES: readonly DispatchState[] = ['accepted', 'started']
export const isOpen = (dispatch: Pick<Dispatch, 'state'>): boolean =>
  OPEN_STATES.includes(dispatch.state)
