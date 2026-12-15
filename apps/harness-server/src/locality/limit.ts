import { randomUUID } from 'node:crypto'
import type { BodyPeers } from './body.ts'
import { createBody } from './body.ts'
import {
  ABSENT,
  type Asked,
  type Limit,
  type LimitAcquireResult,
  type LimitScope,
  type UnitRef,
} from './types.ts'

type LocalLeaseEntry = Readonly<{ key: string; token: string }>

class LocalCounter {
  readonly #max: number
  readonly #byKey = new Map<string, Set<string>>()
  readonly #tokens = new Map<string, LocalLeaseEntry>()

  constructor(max: number) {
    this.#max = max
  }

  acquire(key: string): Readonly<{ kind: 'acquired'; token: string }> | Readonly<{ kind: 'full' }> {
    const bucket = this.#byKey.get(key) ?? new Set<string>()
    if (bucket.size >= this.#max) return { kind: 'full' }
    const token = randomUUID()
    bucket.add(token)
    this.#byKey.set(key, bucket)
    this.#tokens.set(token, { key, token })
    return { kind: 'acquired', token }
  }

  release(token: string): void {
    const entry = this.#tokens.get(token)
    if (entry === undefined) return
    this.#tokens.delete(token)
    const bucket = this.#byKey.get(entry.key)
    bucket?.delete(token)
    if (bucket !== undefined && bucket.size === 0) this.#byKey.delete(entry.key)
  }

  count(key?: string): number {
    if (key !== undefined) return this.#byKey.get(key)?.size ?? 0
    return this.#tokens.size
  }

  dropKey(key: string): void {
    const bucket = this.#byKey.get(key)
    if (bucket === undefined) return
    for (const token of bucket) this.#tokens.delete(token)
    this.#byKey.delete(key)
  }

  clear(): void {
    this.#byKey.clear()
    this.#tokens.clear()
  }
}

type LimitAsk =
  | Readonly<{ op: 'acquire'; key: string }>
  | Readonly<{ op: 'release'; key: string; token: string }>
  | Readonly<{ op: 'count'; key?: string }>

type LimitReply =
  | Readonly<{ op: 'acquired'; token: string }>
  | Readonly<{ op: 'full' }>
  | Readonly<{ op: 'released' }>
  | Readonly<{ op: 'counted'; value: number }>

function isLimitAsk(raw: unknown): raw is LimitAsk {
  if (typeof raw !== 'object' || raw === null) return false
  const op = Reflect.get(raw, 'op')
  const key = Reflect.get(raw, 'key')
  if (op === 'acquire') return typeof key === 'string'
  if (op === 'release')
    return typeof key === 'string' && typeof Reflect.get(raw, 'token') === 'string'
  if (op === 'count') return key === undefined || typeof key === 'string'
  return false
}

function readLimitReply(raw: unknown): LimitReply | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const op = Reflect.get(raw, 'op')
  if (op === 'full' || op === 'released') return { op }
  if (op === 'acquired' && typeof Reflect.get(raw, 'token') === 'string') {
    return { op: 'acquired', token: String(Reflect.get(raw, 'token')) }
  }
  if (op === 'counted' && typeof Reflect.get(raw, 'value') === 'number') {
    return { op: 'counted', value: Number(Reflect.get(raw, 'value')) }
  }
  return undefined
}

export type LimitUnitRef = Extract<UnitRef, { kind: 'tenant' | 'system' }>

function unitForScope(scope: Exclude<LimitScope, 'process'>, key: string): LimitUnitRef {
  return scope === 'tenant' ? { kind: 'tenant', tenant: key } : { kind: 'system' }
}

export function createLimit(
  peersOf: () => BodyPeers | undefined,
  ownsUnit: (unit: LimitUnitRef) => Promise<boolean>,
  drops: Set<(unit: UnitRef) => void>,
  name: string,
  scope: LimitScope,
  max: number,
): Limit {
  const counter = new LocalCounter(max)

  if (scope === 'process') {
    return {
      async acquire(key: string): Promise<Asked<LimitAcquireResult>> {
        const res = counter.acquire(key)
        if (res.kind === 'full') return { kind: 'answered', answer: { kind: 'full' } }
        return {
          kind: 'answered',
          answer: {
            kind: 'acquired',
            lease: {
              async release(): Promise<void> {
                counter.release(res.token)
              },
            },
          },
        }
      },
      async active(key?: string): Promise<Asked<number>> {
        return { kind: 'answered', answer: counter.count(key) }
      },
      withdraw(): void {
        counter.clear()
      },
    }
  }

  const body = createBody<LimitAsk, LimitReply>(
    peersOf,
    drops,
    `locality.limit.${name}`,
    asking => unitForScope(scope, asking.key ?? ''),
    {
      async answer(asking) {
        const unit = unitForScope(scope, asking.key ?? '')
        if (!(await ownsUnit(unit))) return ABSENT
        if (asking.op === 'acquire') {
          const got = counter.acquire(asking.key)
          return got.kind === 'full' ? { op: 'full' } : { op: 'acquired', token: got.token }
        }
        if (asking.op === 'release') {
          counter.release(asking.token)
          return { op: 'released' }
        }
        return { op: 'counted', value: counter.count(asking.key) }
      },
      unpackAsking: raw => (isLimitAsk(raw) ? raw : undefined),
      read: readLimitReply,
      drop(unit) {
        if (scope === 'tenant' && unit.kind === 'tenant') counter.dropKey(unit.tenant)
        if (scope !== 'tenant' && unit.kind === 'system') counter.clear()
      },
    },
  )

  return {
    async acquire(key: string): Promise<Asked<LimitAcquireResult>> {
      const asked = await body.ask({ op: 'acquire', key })
      if (asked.kind === 'absent') return { kind: 'unknown', diagnostic: 'limit_holder_moved' }
      if (asked.kind !== 'answered') return asked
      if (asked.answer.op === 'full') return { kind: 'answered', answer: { kind: 'full' } }
      if (asked.answer.op !== 'acquired')
        return { kind: 'unknown', diagnostic: 'unexpected_limit_reply' }
      const { token } = asked.answer
      return {
        kind: 'answered',
        answer: {
          kind: 'acquired',
          lease: {
            async release(): Promise<void> {
              await body.ask({ op: 'release', key, token })
            },
          },
        },
      }
    },
    async active(key?: string): Promise<Asked<number>> {
      const asked = await body.ask(key === undefined ? { op: 'count' } : { op: 'count', key })
      if (asked.kind === 'absent') return { kind: 'answered', answer: 0 }
      if (asked.kind !== 'answered') return asked
      return asked.answer.op === 'counted'
        ? { kind: 'answered', answer: asked.answer.value }
        : { kind: 'unknown', diagnostic: 'unexpected_limit_reply' }
    },
    withdraw(): void {
      body.withdraw()
      counter.clear()
    },
  }
}
