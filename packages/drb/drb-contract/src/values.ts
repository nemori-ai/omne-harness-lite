import { z } from 'zod'

type Brand<Name extends string> = string & { readonly __brand: Name }
export type DrbId = Brand<'DrbId'>
export type MemberId = Brand<'DrbMemberId'>
export type TenantId = Brand<'DrbTenantId'>
export type Instant = Brand<'DrbInstant'>

const branded = <T extends string>(schema: z.ZodType<string>) => schema as unknown as z.ZodType<T>
export const drbIdSchema = branded<DrbId>(z.string().regex(/^drb_[0-9a-z]{8,64}$/u))
export const memberIdSchema = branded<MemberId>(z.string().regex(/^m[1-9][0-9]{0,8}$/u))
export const tenantIdSchema = branded<TenantId>(z.string().min(1).max(200))
export const instantSchema = branded<Instant>(
  z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u),
)

export const kindNameSchema = z
  .string()
  .max(100)
  .regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)?$/u)
export const DRB_KIND = 'drb'

const jsonSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonSchema),
    z.record(z.string(), jsonSchema),
  ]),
)
export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json }

export const MEMBER_LIMIT = 64

export const DEFINITION_LIMITS = Object.freeze({
  title: 120,
  purpose: 600,
  scope: 600,
  roleName: 80,
  rolePurpose: 400,
  identity: 500,
  neverReason: 200,
  idleMinutes: 525_600,
})
const L = DEFINITION_LIMITS

export const resourceRefSchema = z
  .strictObject({
    kind: kindNameSchema,
    identity: z.string().min(1).max(L.identity),
    scope: jsonSchema.optional(),
  })
  .readonly()
export type ResourceRef = z.infer<typeof resourceRefSchema>

export const roleSchema = z
  .strictObject({ name: z.string().min(1).max(L.roleName), purpose: z.string().max(L.rolePurpose) })
  .readonly()
export type Role = z.infer<typeof roleSchema>

/** One mark for reading only: the revision it was made at, and the places that may be written in spite of it: those there to be written when it was made, and those a person let be written since. */
const readingMarkSchema = z
  .strictObject({ no: z.number().int().min(1), lets: z.array(resourceRefSchema).readonly() })
  .readonly()
export type ReadingMark = z.infer<typeof readingMarkSchema>

const member = z.strictObject({
  id: memberIdSchema,
  ref: resourceRefSchema,
  role: roleSchema,
  directory: z.literal(true).exactOptional(),
  bars: z.literal(true).exactOptional(),
  mark: readingMarkSchema.exactOptional(),
})
export const memberSchema = member.readonly()
export type Member = z.infer<typeof memberSchema>
export type MemberPath = readonly MemberId[]

export type MarkNo = number | 'bars'
/** A member an agent took away that still keeps something from being written. A DRB keeps what was marked in it then. */
const keptMemberSchema = member
  .extend({
    inside: z
      .array(
        z
          .strictObject({
            path: z.array(memberIdSchema).readonly(),
            no: z.union([z.number().int().min(1), z.literal('bars')]),
          })
          .readonly(),
      )
      .readonly()
      .exactOptional(),
  })
  .readonly()
export type KeptMember = z.infer<typeof keptMemberSchema>

const minutes = z.number().int().min(1).max(L.idleMinutes)
export const sleepPolicySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('never'), reason: z.string().max(L.neverReason) }).readonly(),
  z.strictObject({ kind: z.literal('idle'), afterMinutes: minutes }).readonly(),
])
export type SleepPolicy = z.infer<typeof sleepPolicySchema>

const ref = z.string().min(1).max(500)
export type Naming =
  | Readonly<{ title: string; onlyFor?: never }>
  | Readonly<{ title: ''; onlyFor: string }>
const described = z.strictObject({
  revision: z.number().int().min(1),
  purpose: z.string().max(L.purpose),
  scope: z.string().max(L.scope),
  members: z.array(memberSchema).max(MEMBER_LIMIT).readonly(),
  kept: z.array(keptMemberSchema).readonly().exactOptional(),
  sleep: sleepPolicySchema,
})
const unnamed = z.literal('')
const forNobody = z.never().exactOptional()
const titled = described
  .extend({ title: z.string().min(1).max(L.title), onlyFor: forNobody })
  .readonly()
const onlyForOne = described.extend({ title: unnamed, onlyFor: ref }).readonly()
const emptied = described.extend({ title: unnamed, onlyFor: forNobody }).readonly()
export const definitionSchema = z.union([titled, onlyForOne])
export type Definition = z.infer<typeof definitionSchema>

export const actorSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('person'), principal: ref }).readonly(),
  z.strictObject({ kind: z.literal('agent'), principal: ref, consumer: ref }).readonly(),
  z.strictObject({ kind: z.literal('system'), component: ref }).readonly(),
])
export type Actor = z.infer<typeof actorSchema>

export const lifeSchema = z.discriminatedUnion('state', [
  z
    .strictObject({
      state: z.literal('open'),
      sleep: z.enum(['awake', 'sleeping']),
      unused: z.literal(true).exactOptional(),
    })
    .readonly(),
  z.strictObject({ state: z.literal('released'), at: instantSchema, by: actorSchema }).readonly(),
  z.strictObject({ state: z.literal('deleted'), at: instantSchema, by: actorSchema }).readonly(),
])
export type Life = z.infer<typeof lifeSchema>

/** Who last changed what a DRB has, and for which consumer when it was done as a change of what that one has attached. */
const changedSchema = z
  .strictObject({ at: instantSchema, by: actorSchema, through: ref.exactOptional() })
  .readonly()
export type Changed = z.infer<typeof changedSchema>

export const drbSchema = z
  .strictObject({
    id: drbIdSchema,
    tenant: tenantIdSchema,
    definition: z.union([titled, onlyForOne, emptied]),
    minted: z.number().int().min(0),
    createdBy: actorSchema,
    derivedFrom: z
      .strictObject({ drb: drbIdSchema, revision: z.number().int().min(1) })
      .readonly()
      .nullable(),
    life: lifeSchema,
    changed: changedSchema.exactOptional(),
    createdAt: instantSchema,
    updatedAt: instantSchema,
  })
  .refine(({ definition: { title, onlyFor }, life }) => {
    const neither = title === '' && onlyFor === undefined
    return neither === (life.state === 'deleted')
  })
  .readonly()
export type Drb = z.infer<typeof drbSchema>

/** A refusal is a value: what, why, what to do next, and the facts that go with it (the revision it stands at, the new basis). */
export type Refusal<C extends string = string> = Readonly<{
  code: C
  reason: string
  next: string
  detail?: Readonly<Record<string, Json>>
}>
export const refusal = <C extends string>(code: C, reason: string, next: string): Refusal<C> => ({
  code,
  reason,
  next,
})

/** One entry of what was done with a DRB. Appended only; an operation points to its call and copies no outcome, and where a handoff went is read from its session each time (`RecordRead.fate`, null on other entries), never kept. */
export type RecordWhat =
  | Readonly<{
      kind: 'created' | 'adjusted' | 'derived' | 'slept' | 'woke' | 'released' | 'deleted'
      revision: number
    }>
  | Readonly<{
      kind: 'operation'
      member: MemberPath
      operation: string
      request: string | null
      intent: string
    }>
  | Readonly<{ kind: 'call'; of: number; call: string }>
  | Readonly<{ kind: 'no-call'; of: number; reason: string }>
  | Readonly<{ kind: 'handoff'; to: string; input: string }>
  | Readonly<{ kind: 'note'; member: MemberPath | null; words: string; request: string | null }>
  | Readonly<{ kind: 'used' | 'left'; consumer: string }>
  | Readonly<{ kind: 'checked'; members: readonly MemberCheck[] }>
  /** At release this operation had not ended: its call, or `operation #<seq>` while it had made none yet; nothing of it is read into this DRB afterwards. */
  | Readonly<{ kind: 'unsettled-at-release'; call: string }>
export type MemberCheck = Readonly<{
  member: MemberId
  role: string
  verified: boolean
  note?: string
}>
export type RecordEntry = Readonly<{
  drb: DrbId
  seq: number
  at: Instant
  by: Actor
  what: RecordWhat
}>
export type RecordKind = RecordWhat['kind']

type WentOn = Readonly<{ session?: string }>
export type HandoffStanding =
  | (Readonly<{ kind: 'waiting'; returnedFrom: string | null }> & WentOn)
  | (Readonly<{ kind: 'working'; run: string }> & WentOn)
  | (Readonly<{ kind: 'ended'; outcome: 'completed' | 'failed' | 'cancelled'; run: string }> &
      WentOn)
  | (Readonly<{ kind: 'settled'; by: 'cancelled' | 'archived' | 'frozen' }> & WentOn)
  | (Readonly<{ kind: 'not-taken'; reason: string }> & WentOn)
  | Readonly<{ kind: 'absent' }>
export type HandoffFate = HandoffStanding | Readonly<{ kind: 'unavailable'; reason: string }>
export type RecordRead = RecordEntry & Readonly<{ fate: HandoffFate | null }>
