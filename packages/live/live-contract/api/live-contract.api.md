# @omne-harness/live-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `Answer` · `values.d.ts`
- `CallInput` · `legs.d.ts`
- `CallRef` · `values.d.ts`
- `EMPTY_BOOK` · `book.d.ts`
- `EndReason` · `values.d.ts`
- `HandshakeReply` · `legs.d.ts`
- `INTAKE_CARRY` · `intake.d.ts`
- `INTAKE_CONTENTS_MOST` · `intake.d.ts`
- `IntakeContent` · `intake.d.ts`
- `IntakeDelivery` · `intake.d.ts`
- `IntakeEntry` · `intake.d.ts`
- `IntakeGive` · `intake.d.ts`
- `IntakeGiven` · `intake.d.ts`
- `IntakeHost` · `intake.d.ts`
- `IntakeListing` · `intake.d.ts`
- `IntakeSessionPort` · `intake.d.ts`
- `IntakeSource` · `intake.d.ts`
- `IntakeSourceView` · `intake.d.ts`
- `IntakeSourcesReply` · `intake.d.ts`
- `IntakeStop` · `intake.d.ts`
- `IntakeSwitchReply` · `intake.d.ts`
- `LIVE_INTAKE_SOURCES_POINT` · `intake.d.ts`
- `Leg` · `values.d.ts`
- `LegBook` · `book.d.ts`
- `LegChange` · `legs.d.ts`
- `LegDecision` · `decide.d.ts`
- `LegEffect` · `decide.d.ts`
- `LegInputFate` · `values.d.ts`
- `LegInputFatePort` · `legs.d.ts`
- `LegOperation` · `decide.d.ts`
- `LegRef` · `values.d.ts`
- `LegRefusal` · `values.d.ts`
- `LegReply` · `legs.d.ts`
- `LegState` · `values.d.ts`
- `LegView` · `values.d.ts`
- `LiveIntake` · `intake.d.ts`
- `LiveLegs` · `legs.d.ts`
- `LoginRef` · `values.d.ts`
- `NO_LIVE_MODEL` · `values.d.ts`
- `NotOpenedCause` · `values.d.ts`
- `Offer` · `values.d.ts`
- `OfferInput` · `legs.d.ts`
- `OfferOperation` · `decide.d.ts`
- `OfferReply` · `legs.d.ts`
- `Phase` · `values.d.ts`
- `RecognizeInput` · `legs.d.ts`
- `Refused` · `legs.d.ts`
- `RequestId` · `values.d.ts`
- `SessionId` · `values.d.ts`
- `SessionInputPort` · `legs.d.ts`
- `SubscribeReply` · `legs.d.ts`
- `TakeReply` · `legs.d.ts`
- `TenantId` · `values.d.ts`
- `Unavailable` · `legs.d.ts`
- `UpstreamCause` · `values.d.ts`
- `decide` · `decide.d.ts`
- `findLeg` · `book.d.ts`
- `follow` · `decide.d.ts`
- `followIn` · `book.d.ts`
- `forget` · `book.d.ts`
- `intakeEntryProblem` · `intake.d.ts`
- `intakeSourceProblem` · `intake.d.ts`
- `isIntakeSourceName` · `intake.d.ts`
- `offerTarget` · `book.d.ts`
- `openLeg` · `decide.d.ts`
- `recognizeLeg` · `book.d.ts`
- `record` · `book.d.ts`
- `sameLeg` · `values.d.ts`
- `viewOf` · `values.d.ts`

## 入口 `./testing` · `testing/index.d.ts`

- `LegsCase` · `testing/conformance.d.ts`
- `MemoryLegs` · `testing/memory.d.ts`
- `createMemoryLegs` · `testing/memory.d.ts`
- `legsConformance` · `testing/conformance.d.ts`

## 声明文件 `book.d.ts`

```ts
import {
  type Leg,
  type LegRef,
  type LoginRef,
  type RequestId,
  type SessionId,
  type TenantId,
} from './values.ts'
export type LegBook = Readonly<{
  legs: ReadonlyMap<string, Leg>
  latest: ReadonlyMap<string, string>
  requests: ReadonlyMap<string, string>
}>
export declare const EMPTY_BOOK: LegBook
export declare function findLeg(book: LegBook, ref: LegRef, tenant: TenantId): Leg | undefined
export declare function offerTarget(
  book: LegBook,
  input: Readonly<{
    tenant: TenantId
    session: SessionId
    login: LoginRef
    request: RequestId
  }>,
): Leg | undefined
export declare function recognizeLeg(
  book: LegBook,
  input: Readonly<{
    tenant: TenantId
    session: SessionId
    login: LoginRef
    request: RequestId
  }>,
): Leg | undefined
export declare function followIn(book: LegBook, leg: Leg): Leg
export declare function record(book: LegBook, legs: readonly Leg[]): LegBook
export declare function forget(book: LegBook, ref: LegRef): LegBook
```

## 声明文件 `decide.d.ts`

```ts
import {
  type Answer,
  type CallRef,
  type Leg,
  type LegRef,
  type LegRefusal,
  type LegInputFate,
  type LegView,
  type LoginRef,
  type Offer,
  type RequestId,
  type UpstreamCause,
} from './values.ts'
export type OfferOperation = Readonly<{
  op: 'offer'
  login: LoginRef
  request: RequestId
  offer: Offer
  fresh: LegRef
}>
export type LegOperation =
  | OfferOperation
  | Readonly<{
      op: 'leave'
    }>
  | Readonly<{
      op: 'take'
      call: CallRef
    }>
  | Readonly<{
      op: 'answer'
      call: CallRef
      answer: Answer
    }>
  | Readonly<{
      op: 'not-opened'
      call: CallRef
      cause: UpstreamCause
    }>
  | Readonly<{
      op: 'call-closed'
      call: CallRef
      outcome: string
    }>
  | Readonly<{
      op: 'expire'
      fate: LegInputFate
    }>
  | Readonly<{
      op: 'session-refused'
      reason: string
    }>
  | Readonly<{
      op: 'runtime-lost'
    }>
export type LegEffect =
  | Readonly<{
      effect: 'deliver-input'
      leg: LegRef
      login: LoginRef
    }>
  | Readonly<{
      effect: 'arm-expiry'
      leg: LegRef
    }>
  | Readonly<{
      effect: 'cancel-expiry'
      leg: LegRef
    }>
  | Readonly<{
      effect: 'push-answer'
      leg: LegRef
      login: LoginRef
      answer: Answer
    }>
  | Readonly<{
      effect: 'announce'
      view: LegView
    }>
export type LegDecision =
  | Readonly<{
      kind: 'execute'
      legs: readonly Leg[]
      effects: readonly LegEffect[]
    }>
  | Readonly<{
      kind: 'refuse'
      reason: LegRefusal
    }>
  | Readonly<{
      kind: 'idempotent'
      leg: Leg
    }>
  | Readonly<{
      kind: 'unreachable'
      invariant: string
    }>
export declare function openLeg(operation: OfferOperation): LegDecision
export declare function decide(leg: Leg, operation: LegOperation): LegDecision
export declare function follow(leg: Leg, find: (ref: LegRef) => Leg | undefined): Leg
```

## 声明文件 `index.d.ts`

```ts
export * from './book.ts'
export * from './decide.ts'
export type * from './legs.ts'
export * from './values.ts'
export * from './intake.ts'
```

## 声明文件 `intake.d.ts`

```ts
import type { Unavailable } from './legs.ts'
import type { LegRef, SessionId, TenantId } from './values.ts'
export declare const LIVE_INTAKE_SOURCES_POINT = 'live.intake-sources'
export type IntakeContent = Readonly<{
  storage: string
  key: string
  mediaType: string
  bytes: string
  digest: string
}>
export declare const INTAKE_CONTENTS_MOST = 8
export declare const INTAKE_CARRY = 1
export type IntakeEntry = Readonly<{
  text: string
  contents?: readonly IntakeContent[]
  wake?: boolean
  quiet?: boolean
}>
export type IntakeHost = Readonly<{
  tenant: TenantId
  session: SessionId
  member: string
  principal: unknown
  emit(entry: IntakeEntry): void
  fail(reason: string): void
}>
export type IntakeStop = () => unknown
export type IntakeSource = Readonly<{
  name: string
  label: string
  enabled: boolean
  carry?: number
  start(host: IntakeHost): IntakeStop | Promise<IntakeStop>
}>
export type IntakeListing =
  | Readonly<{
      kind: 'read'
      items: ReadonlyMap<string, IntakeSource>
      conflicts: readonly string[]
    }>
  | Unavailable
export type IntakeSourceView =
  | Readonly<{
      source: string
      label: string
      default: boolean
      on: boolean
    }>
  | Readonly<{
      source: string
      conflict: true
    }>
export type IntakeSourcesReply =
  | Readonly<{
      kind: 'sources'
      sources: readonly IntakeSourceView[]
    }>
  | Unavailable
export type IntakeSwitchReply =
  | Readonly<{
      kind: 'source'
      view: IntakeSourceView
    }>
  | Readonly<{
      kind: 'not-found'
    }>
  | Unavailable
export interface LiveIntake {
  sources(
    input: Readonly<{
      tenant: TenantId
      session: SessionId
    }>,
  ): Promise<IntakeSourcesReply>
  switch(
    input: Readonly<{
      tenant: TenantId
      leg: LegRef
      source: string
      on: boolean
    }>,
  ): Promise<IntakeSwitchReply>
}
export type IntakeDelivery = 'accepted' | 'refused' | 'unknown'
export type IntakeGive = Readonly<{
  tenant: TenantId
  session: SessionId
  source: string
  member: string
  entry: unknown
  request: string
}>
export type IntakeGiven =
  | Readonly<{
      kind: 'accepted'
    }>
  | Readonly<{
      kind: 'refused'
      why: 'no-call' | 'source-off' | 'invalid'
      detail: string
    }>
  | Readonly<{
      kind: 'too-fast'
      waitMs: number
    }>
  | Readonly<{
      kind: 'unknown'
    }>
  | Unavailable
export type IntakeSessionPort = Readonly<{
  entry(
    input: Readonly<{
      leg: LegRef
      source: string
      sequence: number
      carry: number
      entry: IntakeEntry
    }>,
  ): Promise<IntakeDelivery>
  stopped(
    input: Readonly<{
      leg: LegRef
      source: string
      reason: string
    }>,
  ): Promise<IntakeDelivery>
}>
export declare const isIntakeSourceName: (name: string) => boolean
export declare function intakeSourceProblem(item: unknown): string | null
export declare function intakeEntryProblem(entry: unknown): string | null
```

## 声明文件 `legs.d.ts`

```ts
import type {
  Answer,
  CallRef,
  LegRef,
  LegInputFate,
  LegRefusal,
  LegView,
  LoginRef,
  Offer,
  RequestId,
  SessionId,
  TenantId,
  UpstreamCause,
} from './values.ts'
export type Unavailable = Readonly<{
  kind: 'unavailable'
}>
export type Refused = Readonly<{
  kind: 'refused'
  reason: LegRefusal | 'unreachable'
}>
export type LegReply = Readonly<{
  kind: 'leg'
  view: LegView
}>
export type OfferReply = LegReply | Refused | Unavailable
export type TakeReply =
  | Readonly<{
      kind: 'offer'
      offer: Offer
    }>
  | Refused
  | Unavailable
export type HandshakeReply =
  | Readonly<{
      kind: 'done'
    }>
  | Refused
  | Unavailable
export type SubscribeReply =
  | Readonly<{
      kind: 'subscribed'
      stop(): void
    }>
  | Unavailable
export type LegChange =
  | Readonly<{
      kind: 'changed'
      view: LegView
    }>
  | Readonly<{
      kind: 'answer'
      leg: LegRef
      answer: Answer
    }>
export type OfferInput = Readonly<{
  tenant: TenantId
  session: SessionId
  login: LoginRef
  request: RequestId
  offer: Offer
  sources?: readonly string[]
}>
export type RecognizeInput = Readonly<{
  tenant: TenantId
  session: SessionId
  login: LoginRef
  request: RequestId
}>
export type CallInput = Readonly<{
  leg: LegRef
  tenant: TenantId
  call: CallRef
}>
export type SessionInputPort = (
  input: Readonly<{
    tenant: TenantId
    session: SessionId
    login: LoginRef
    leg: LegRef
  }>,
) => Promise<
  | Readonly<{
      kind: 'accepted'
    }>
  | Readonly<{
      kind: 'refused'
      reason: string
    }>
  | Readonly<{
      kind: 'not-given'
    }>
  | Readonly<{
      kind: 'unknown'
    }>
>
export type LegInputFatePort = (
  input: Readonly<{
    tenant: TenantId
    session: SessionId
    login: LoginRef
    leg: LegRef
  }>,
) => Promise<LegInputFate>
export interface LiveLegs {
  offer(input: OfferInput): Promise<OfferReply>
  recognize(input: RecognizeInput): Promise<LegReply | Unavailable>
  leave(
    input: Readonly<{
      tenant: TenantId
      leg: LegRef
    }>,
  ): Promise<LegReply | Unavailable>
  lose(
    input: Readonly<{
      tenant: TenantId
      leg: LegRef
    }>,
  ): Promise<LegReply | Unavailable>
  subscribe(
    input: Readonly<{
      tenant: TenantId
      login: LoginRef
      leg: LegRef
    }>,
    listener: (change: LegChange) => void,
  ): SubscribeReply
  take(input: CallInput): Promise<TakeReply>
  answer(
    input: CallInput &
      Readonly<{
        answer: Answer
      }>,
  ): Promise<HandshakeReply>
  notOpened(
    input: CallInput &
      Readonly<{
        cause: UpstreamCause
      }>,
  ): Promise<HandshakeReply>
  closed(
    input: CallInput &
      Readonly<{
        outcome: string
      }>,
  ): Promise<HandshakeReply>
}
```

## 声明文件 `testing/conformance.d.ts`

```ts
import type { LiveLegs, SessionInputPort } from '../legs.ts'
export type LegsCase = Readonly<{
  name: string
  run(make: (sessionInput: SessionInputPort) => Promise<LiveLegs>): Promise<void>
}>
export declare const legsConformance: readonly LegsCase[]
```

## 声明文件 `testing/index.d.ts`

```ts
export { legsConformance, type LegsCase } from './conformance.ts'
export { createMemoryLegs, type MemoryLegs } from './memory.ts'
```

## 声明文件 `testing/memory.d.ts`

```ts
import type { LiveLegs, SessionInputPort } from '../legs.ts'
import { type Leg, type LegInputFate, type LegRef } from '../values.ts'
export type MemoryLegs = LiveLegs &
  Readonly<{
    expire(leg: LegRef, fate?: LegInputFate): void
    dispose(): void
    legs(): readonly Leg[]
  }>
export declare function createMemoryLegs(sessionInput: SessionInputPort): MemoryLegs
```

## 声明文件 `values.d.ts`

```ts
export type TenantId = string
export type SessionId = string
export type LoginRef = string
export type RequestId = string
export type CallRef = string
export type Offer = string
export type Answer = string
export type LegRef = Readonly<{
  tenant: TenantId
  session: SessionId
  leg: string
}>
export declare const NO_LIVE_MODEL = 'no-live-model'
export type LegState = 'ready' | 'taken' | 'connected' | 'ended'
export type UpstreamCause = 'refused' | 'unreachable' | 'unknown'
export type NotOpenedCause =
  | Readonly<{
      by: 'upstream'
      cause: UpstreamCause
    }>
  | Readonly<{
      by: 'session'
      reason: string
    }>
export type EndReason =
  | Readonly<{
      kind: 'left'
    }>
  | Readonly<{
      kind: 'expired'
    }>
  | Readonly<{
      kind: 'not-opened'
      cause: NotOpenedCause
    }>
  | Readonly<{
      kind: 'call-closed'
      outcome: string
    }>
  | Readonly<{
      kind: 'superseded'
      by: LegRef
    }>
  | Readonly<{
      kind: 'runtime-lost'
    }>
export type LegInputFate = 'waiting' | 'taken' | 'gone' | 'unknown'
export type Phase =
  | Readonly<{
      state: 'ready'
      extended?: true
    }>
  | Readonly<{
      state: 'taken'
      call: CallRef
    }>
  | Readonly<{
      state: 'connected'
      call: CallRef
      answer: Answer
    }>
  | Readonly<{
      state: 'ended'
      reason: EndReason
    }>
export type Leg = Readonly<{
  ref: LegRef
  login: LoginRef
  request: RequestId
  offer: Offer
  phase: Phase
}>
export type LegView =
  | Readonly<{
      leg: LegRef
      state: 'ready' | 'taken' | 'connected'
    }>
  | Readonly<{
      leg: LegRef
      state: 'ended'
      reason: EndReason
    }>
export type LegRefusal =
  | 'already-in-call'
  | 'connecting'
  | 'in-call'
  | 'not-ready'
  | 'already-taken'
  | 'not-taker'
  | 'peer-gone'
export declare function viewOf(leg: Leg): LegView
export declare function sameLeg(a: LegRef, b: LegRef): boolean
```
