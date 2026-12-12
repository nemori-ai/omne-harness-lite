import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ModelInputRejection } from './judge-request.ts'

export const MODEL_INPUT_LIMITS = Object.freeze({
  maxNodes: 100_000,
  maxDepth: 64,
  maxStringLength: 8_388_608,
  maxTotalStringLength: 16_777_216,
  maxArrayLength: 16_384,
  maxObjectMembers: 64,
  maxKeyLength: 128,
})

export function rejected(field: string, reason: ModelInputRejection['reason']) {
  return fail<ModelInputRejection>({ field, reason })
}

type Captured = { keys: readonly PropertyKey[]; array: boolean }
function inspect(value: object, field: string): Outcome<Captured, ModelInputRejection> {
  let array: boolean
  let prototype: unknown
  let keys: readonly PropertyKey[]
  try {
    array = Array.isArray(value)
    prototype = Object.getPrototypeOf(value)
    keys = Reflect.ownKeys(value)
  } catch {
    return rejected(field, 'unreadable')
  }
  if (array ? prototype !== Array.prototype : prototype !== null && prototype !== Object.prototype)
    return rejected(field, 'prototype')
  return succeed({ keys, array })
}
export function dataField(
  value: object,
  key: PropertyKey,
  field: string,
  arrayLength = false,
): Outcome<PropertyDescriptor, ModelInputRejection> {
  let descriptor: PropertyDescriptor | undefined
  try {
    descriptor = Object.getOwnPropertyDescriptor(value, key)
  } catch {
    return rejected(field, 'unreadable')
  }
  if (descriptor === undefined) return rejected(field, 'missing')
  if (!('value' in descriptor)) return rejected(field, 'accessor')
  if (!descriptor.enumerable && !arrayLength) return rejected(field, 'non-enumerable')
  return succeed(descriptor)
}

function arrayLength(value: object, field: string): Outcome<number, ModelInputRejection> {
  const length = dataField(value, 'length', field, true)
  if ('failure' in length) return length
  const size: unknown = length.ok.value
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0)
    return rejected(field, 'type')
  if (size > MODEL_INPUT_LIMITS.maxArrayLength) return rejected(field, 'budget-array')
  return succeed(size)
}

function arrayShape(
  value: object,
  keys: readonly PropertyKey[],
  field: string,
): Outcome<number, ModelInputRejection> {
  const length = arrayLength(value, field)
  if ('failure' in length) return length
  const size = length.ok
  if (keys.some(key => typeof key === 'symbol')) return rejected(field, 'symbol-key')
  for (const key of keys) {
    if (key === 'length') continue
    if (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= size)
      return rejected(field, 'unknown-field')
  }
  if (keys.length !== size + 1) return rejected(field, 'sparse')
  return succeed(size)
}

export type TreeUsage = Readonly<{ nodes: number; strings: number; depth: number }>
type Taken = Readonly<{ value: unknown; usage: TreeUsage }>

const judgedTrees = new WeakMap<object, TreeUsage>()

export const isJudgedTree = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && judgedTrees.has(value)

export function rememberJudged<T extends object>(tree: T, usage: TreeUsage): T {
  judgedTrees.set(freezeTree(tree), usage)
  return tree
}

export class InputTree {
  private nodes: number
  private strings = 0
  private deepest = 0
  private readonly ancestors = new Set<object>()
  constructor(admit = false) {
    this.nodes = admit ? 1 : 0
  }
  take(value: unknown, field: string, depth = 1): Outcome<Taken, ModelInputRejection> {
    const known = this.reused(value, depth)
    if (known !== undefined) return succeed({ value, usage: known })
    const before = { nodes: this.nodes, strings: this.strings }
    this.deepest = depth
    const copied = this.copy(value, field, depth)
    if ('failure' in copied) return copied
    const usage = {
      nodes: this.nodes - before.nodes,
      strings: this.strings - before.strings,
      depth: this.deepest - depth + 1,
    }
    return succeed({ value: copied.ok, usage })
  }
  private reused(value: unknown, depth: number): TreeUsage | undefined {
    const known = typeof value === 'object' && value !== null ? judgedTrees.get(value) : undefined
    if (known === undefined || !this.fits(known, depth)) return undefined
    this.nodes += known.nodes
    this.strings += known.strings
    this.deepest = Math.max(this.deepest, depth + known.depth - 1)
    return known
  }
  private fits(usage: TreeUsage, depth: number): boolean {
    return (
      this.nodes + usage.nodes <= MODEL_INPUT_LIMITS.maxNodes &&
      this.strings + usage.strings <= MODEL_INPUT_LIMITS.maxTotalStringLength &&
      depth + usage.depth - 1 <= MODEL_INPUT_LIMITS.maxDepth
    )
  }
  key(key: string, field: string): ModelInputRejection | null {
    if (key.length > MODEL_INPUT_LIMITS.maxKeyLength) return { field, reason: 'budget-key' }
    this.strings += key.length
    return this.strings > MODEL_INPUT_LIMITS.maxTotalStringLength
      ? { field, reason: 'budget-strings' }
      : null
  }
  copy(value: unknown, field: string, depth = 1): Outcome<unknown, ModelInputRejection> {
    if (this.reused(value, depth) !== undefined) return succeed(value)
    this.nodes += 1
    if (this.nodes > MODEL_INPUT_LIMITS.maxNodes) return rejected(field, 'budget-nodes')
    if (typeof value === 'string') return this.copyString(value, field)
    if (value === null || typeof value === 'boolean' || typeof value === 'number')
      return succeed(value)
    if (typeof value !== 'object') return rejected(field, 'type')
    if (depth > MODEL_INPUT_LIMITS.maxDepth) return rejected(field, 'budget-depth')
    this.deepest = Math.max(this.deepest, depth)
    if (this.ancestors.has(value)) return rejected(field, 'cycle')
    const observed = inspect(value, field)
    if ('failure' in observed) return observed
    this.ancestors.add(value)
    const copied = observed.ok.array
      ? this.array(value, observed.ok.keys, field, depth)
      : this.record(value, observed.ok.keys, field, depth)
    this.ancestors.delete(value)
    return copied
  }
  private copyString(value: string, field: string): Outcome<string, ModelInputRejection> {
    if (value.length > MODEL_INPUT_LIMITS.maxStringLength) return rejected(field, 'budget-string')
    this.strings += value.length
    if (this.strings > MODEL_INPUT_LIMITS.maxTotalStringLength)
      return rejected(field, 'budget-strings')
    return succeed(value)
  }
  private array(
    value: object,
    keys: readonly PropertyKey[],
    field: string,
    depth: number,
  ): Outcome<unknown, ModelInputRejection> {
    const shape = arrayShape(value, keys, field)
    if ('failure' in shape) return shape
    const size = shape.ok
    const result: unknown[] = []
    for (let index = 0; index < size; index += 1) {
      const entry = dataField(value, String(index), field)
      if ('failure' in entry) return entry
      const copied = this.copy(entry.ok.value, field, depth + 1)
      if ('failure' in copied) return copied
      result.push(copied.ok)
    }
    return succeed(result)
  }
  private record(
    value: object,
    keys: readonly PropertyKey[],
    field: string,
    depth: number,
  ): Outcome<unknown, ModelInputRejection> {
    if (keys.length > MODEL_INPUT_LIMITS.maxObjectMembers) return rejected(field, 'budget-members')
    const result: Record<string, unknown> = {}
    for (const key of keys) {
      if (typeof key !== 'string') return rejected(field, 'symbol-key')
      const budget = this.key(key, field)
      if (budget) return fail(budget)
      const entry = dataField(value, key, field)
      if ('failure' in entry) return entry
      const copied = this.copy(entry.ok.value, field, depth + 1)
      if ('failure' in copied) return copied
      Object.defineProperty(result, key, {
        value: copied.ok,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    return succeed(result)
  }
}

/** Only call on owned, already bounded data. It never sees principal or tenant. */
export function freezeTree<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) freezeTree(child)
    Object.freeze(value)
  }
  return value
}

/** Checks the keys of a root against those it must have and those it may have; gives the ones it may have that are there. */
export function captureRoot(
  value: object,
  keys: readonly string[],
  optional: readonly string[] = [],
): Outcome<readonly string[], ModelInputRejection> {
  const observed = inspect(value, '')
  if ('failure' in observed) return observed
  if (observed.ok.array) return rejected('', 'type')
  for (const key of observed.ok.keys) {
    if (typeof key !== 'string') return rejected('', 'symbol-key')
    if (!keys.includes(key) && !optional.includes(key)) return rejected('', 'unknown-field')
  }
  for (const key of keys) if (!observed.ok.keys.includes(key)) return rejected(`/${key}`, 'missing')
  return succeed(optional.filter(key => observed.ok.keys.includes(key)))
}
