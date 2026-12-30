import { z } from 'zod'
import type { AcceptRefusal } from './accept.ts'
import type { MessageRefusal } from './message.ts'
import type { TransitionRefusal } from './transition.ts'
import type { DispatchShown } from './work-end.ts'
import {
  TEXT_CEILING,
  modeSchema,
  sessionRefSchema,
  type Dispatch,
  type DispatchId,
  type DispatchState,
  type SessionRef,
  type TenantId,
  loopNameSchema,
  effortSchema,
  shortNameSchema,
  reportShapeSchema,
} from './values.ts'

/** What an operation of this group answers. `unknown`: it is not known whether the facts were written. */
export type Outcome<T, R> =
  | Readonly<{ kind: 'done'; value: T; recalled: boolean }>
  | Readonly<{ kind: 'refused'; reason: R; detail?: string }>
  | Readonly<{ kind: 'basis-unavailable' }>
  | Readonly<{ kind: 'unknown' }>

export type ParseRefusal = 'invalid-request'

/** Who calls, as a trusted adapter states it. `subject` is the verified principal; a model never builds this. */
export type CallContext = Readonly<{
  tenant: TenantId
  subject: unknown
  session: SessionRef
  /** The message of the session that made this call: a spawn is forked before it. Null where no model step made it. */
  asking: string | null
  callId?: string | null
}>

const text = z.string().min(1).max(TEXT_CEILING)

const callSchema = z.string().min(1).max(400)

export const ALLOW_CEILING = 16
export const permittedCallSchema = z
  .strictObject({
    tool: z.string().min(1).max(200),
    command: z.string().min(1).max(200),
    intent: z.string().min(1).max(4000).exactOptional(),
    params: z.record(z.string(), z.json()),
  })
  .readonly()
export type PermittedCall = z.infer<typeof permittedCallSchema>

const ordinaryRequest = z
  .strictObject({
    mode: modeSchema.exclude(['workflow']),
    agent: z.string().min(1).max(200).optional(),
    instruction: text,
    /** The shape the dispatcher hopes the report has. Handed over and echoed, never checked. */
    expectation: z.string().max(4000).nullable().optional(),
    shape: reportShapeSchema.nullable().optional(),
    /** The reference of the dispatching call: the identity of this request, and where its wait is. */
    call: callSchema,
    loop: loopNameSchema.nullable().optional(),
    model: z.string().min(1).max(200).nullable().optional(),
    effort: effortSchema.nullable().optional(),
    name: shortNameSchema.optional(),
    isolated: z.boolean().optional(),
    allow: z.array(permittedCallSchema).max(ALLOW_CEILING).readonly().optional(),
  })
  .readonly()
  .refine(({ isolated, name }) => isolated !== true || name !== undefined, {
    path: ['name'],
    message: 'work in copies of its own is named',
  })
  .refine(({ mode, isolated }) => mode !== 'handoff' || isolated === undefined, {
    path: ['isolated'],
    message: 'a handoff goes on in the same place',
  })
  .refine(({ mode, allow }) => mode !== 'handoff' || allow === undefined, {
    path: ['allow'],
    message: 'a handoff carries no permission of this session',
  })
  .refine(request => request.mode === 'spawn' || request.agent !== undefined, {
    path: ['agent'],
    message: 'only a spawn may leave the agent definition out',
  })
/** The model and the effort of steps of a published workflow, each step by its name, in place of what its author wrote. */
export const stepModelsSchema = z
  .record(
    z.string().min(1).max(200),
    z
      .strictObject({
        model: z.string().min(1).max(200).exactOptional(),
        effort: effortSchema.exactOptional(),
      })
      .readonly(),
  )
  .readonly()
export type StepModels = z.infer<typeof stepModelsSchema>

const workflow = { mode: z.literal('workflow'), instruction: text, call: callSchema }

export const dispatchRequestSchema = z.union([
  ordinaryRequest,
  z.strictObject({ ...workflow, graph: z.json() }).readonly(),
  z
    .strictObject({
      ...workflow,
      definition: loopNameSchema,
      models: stepModelsSchema.exactOptional(),
    })
    .readonly(),
])
export type DispatchRequest = z.infer<typeof dispatchRequestSchema>

export const MESSAGE_MEDIA_CEILING = 8

export const contentReferenceSchema = z
  .strictObject({
    storage: z.string().min(1).max(200),
    key: z.string().min(1).max(512),
    mediaType: z.string().min(1).max(255),
    bytes: z.string().regex(/^(0|[1-9][0-9]*)$/u),
    digest: z.string().min(1).max(200),
  })
  .readonly()
export type ContentRef = z.infer<typeof contentReferenceSchema>

export const messageRequestSchema = z
  .strictObject({
    to: sessionRefSchema,
    text,
    id: z.string().min(1).max(200),
    media: z.array(contentReferenceSchema).max(MESSAGE_MEDIA_CEILING).readonly().optional(),
  })
  .readonly()
export type MessageRequest = z.infer<typeof messageRequestSchema>

export const reportTextSchema = text

export type MessageSent = Readonly<{ to: SessionRef; input: string }>

export type WithdrawRefusal = TransitionRefusal | 'no-such-dispatch' | 'not-permitted'
export type ReportRefusal = TransitionRefusal | 'not-dispatched' | 'not-permitted'
export type ShowRefusal = 'no-such-dispatch' | 'not-permitted'

export type DispatchQuery = Readonly<{
  by: Readonly<{ dispatcher: SessionRef }> | Readonly<{ sessions: readonly SessionRef[] }>
  states?: readonly DispatchState[]
}>

export interface Dispatching {
  dispatch(
    ctx: CallContext,
    request: z.input<typeof dispatchRequestSchema>,
  ): Promise<Outcome<Dispatch, ParseRefusal | AcceptRefusal>>
  withdraw(ctx: CallContext, id: DispatchId): Promise<Outcome<Dispatch, WithdrawRefusal>>
  report(ctx: CallContext, text: string): Promise<Outcome<Dispatch, ParseRefusal | ReportRefusal>>
  message(
    ctx: CallContext,
    request: z.input<typeof messageRequestSchema>,
  ): Promise<Outcome<MessageSent, ParseRefusal | MessageRefusal>>
  show(ctx: CallContext, id: DispatchId): Promise<Outcome<DispatchShown, ShowRefusal>>
  list(
    ctx: CallContext,
    query: DispatchQuery,
  ): Promise<Outcome<readonly Dispatch[], 'not-permitted'>>
}

export type CallClosing = 'withdrawn' | 'stopped' | 'ended'

/** What the provider and the adapters drive: nothing here is asked by an agent. */
export interface DispatchReconciling {
  advance(tenant: TenantId, id: DispatchId): Promise<void>
  reconcile(tenant: TenantId): Promise<'done' | 'unavailable'>
  dispatcherArchived(tenant: TenantId, dispatcher: SessionRef): Promise<'done' | 'unavailable'>
  callClosed(tenant: TenantId, call: string, how: CallClosing): Promise<'done' | 'unavailable'>
}
