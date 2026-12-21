import type { Tiktoken } from 'js-tiktoken/lite'
import {
  loadNativeTokenizerBinding,
  type NativePieceCacheInstance,
  type NativeTokenizerBinding,
  type NativeTokenizerOperatorInstance,
} from './native-operator.ts'
import type { TiktokenRanks } from './resources.ts'

type RankLookup = (bytes: Uint8Array, start: number, end: number) => number | undefined
type EngineSnapshot = Readonly<{
  pattern: string
  lookup: RankLookup
  finite: boolean
  flatBytes: Uint8Array
  lengths: number[]
  ranks: number[]
}>
type Part = {
  readonly start: number
  end: number
  previous: Part | undefined
  next: Part | undefined
  epoch: number
  alive: boolean
}
type Edge = Readonly<{
  left: Part
  right: Part
  leftEpoch: number
  rightEpoch: number
  rank: number
}>
type MergeState = { head: Part | undefined; heap: Edge[] }

function snapshotPinnedEngine(engine: unknown): EngineSnapshot {
  const incompatible = () => new TypeError('incompatible js-tiktoken 1.0.21 runtime shape')
  if (
    typeof engine !== 'object' ||
    engine === null ||
    !('patStr' in engine) ||
    typeof engine.patStr !== 'string' ||
    !('rankMap' in engine) ||
    !(engine.rankMap instanceof Map)
  )
    throw incompatible()
  const entries: ReadonlyMap<unknown, unknown> = engine.rankMap
  let maxTokenBytes = 0
  let finite = true
  let totalBytes = 0
  const decoded: { readonly bytes: Uint8Array; readonly rank: number }[] = []
  for (const [key, rank] of entries) {
    if (typeof key !== 'string' || typeof rank !== 'number') throw incompatible()
    const bytes = key === '' ? new Uint8Array(0) : Uint8Array.from(key.split(',').map(Number))
    maxTokenBytes = Math.max(maxTokenBytes, bytes.length)
    totalBytes += bytes.length
    finite &&= Number.isFinite(rank)
    decoded.push({ bytes, rank })
  }
  const flatBytes = new Uint8Array(totalBytes)
  const lengths: number[] = []
  const rankList: number[] = []
  let offset = 0
  for (const item of decoded) {
    flatBytes.set(item.bytes, offset)
    offset += item.bytes.length
    lengths.push(item.bytes.length)
    rankList.push(item.rank)
  }
  const ranks = entries as ReadonlyMap<string, number>
  return {
    pattern: engine.patStr,
    finite,
    flatBytes,
    lengths,
    ranks: rankList,
    lookup: (bytes, start, end) =>
      end - start > maxTokenBytes ? undefined : ranks.get(bytes.subarray(start, end).join(',')),
  }
}

type PinnedEngine = {
  readonly snapshot: EngineSnapshot
  pattern: RegExp | undefined
  nativeOperator: NativeTokenizerOperatorInstance | null | undefined
}
const pinned = new WeakMap<object, PinnedEngine>()
const encoder = new TextEncoder()
const defaultNativeBinding = loadNativeTokenizerBinding()

export type ReusePiece = {
  (piece: Readonly<{ text: string; calculate: () => number }>): number
  peek?: (text: string) => number | undefined
  store?: (text: string, tokens: number) => void
}
export type OrdinaryCounter = {
  (text: string, reuse?: ReusePiece, cancelled?: () => void, cancellationBytes?: Uint8Array): number
  countOffsets?: (
    cache: NativePieceCacheInstance,
    lease: number,
    text: string,
    boundaries: readonly number[],
    cancellationBytes?: Uint8Array,
  ) => number
}

export function createOrdinaryCounter(
  engine: Tiktoken,
  nativeBinding: NativeTokenizerBinding | null = defaultNativeBinding,
): OrdinaryCounter {
  const pinnedEngine = pinEngine(engine)
  const snapshot = pinnedEngine.snapshot
  if (!snapshot.finite) return text => (text === '' ? 0 : engine.encode(text, [], []).length)
  return (text, reuse, cancelled = () => {}, cancellationBytes) =>
    countOrdinary(pinnedEngine, nativeBinding, text, reuse, cancelled, cancellationBytes)
}

export function createRanksOrdinaryCounter(
  ranks: TiktokenRanks,
  fallbackEngine: () => Tiktoken,
  nativeBinding: NativeTokenizerBinding | null = defaultNativeBinding,
): OrdinaryCounter {
  if (nativeBinding !== null) {
    let operator: NativeTokenizerOperatorInstance | undefined
    try {
      operator = nativeBinding.NativeTokenizerOperator.fromBpeRanks(ranks.patStr, ranks.bpeRanks)
    } catch {
      operator = undefined
    }
    if (operator !== undefined) {
      const active = operator
      let compiledPattern: RegExp | undefined
      const counter: OrdinaryCounter = (text, reuse, cancelled = () => {}, cancellationBytes) => {
        if (text === '') return 0
        if (reuse === undefined) {
          cancelled()
          return Number(active.countOrdinaryText(text, cancellationBytes))
        }
        const pattern = (compiledPattern ??= new RegExp(ranks.patStr, 'ug'))
        pattern.lastIndex = 0
        return countWithNativePieceBatch(text, pattern, active, reuse, cancelled, cancellationBytes)
      }
      const offsetCached = active.countOffsetsCached?.bind(active)
      if (offsetCached !== undefined)
        counter.countOffsets = (cache, lease, text, boundaries, cancellationBytes) =>
          Number(offsetCached(cache, lease, text, [...boundaries], cancellationBytes))
      return counter
    }
  }
  let lazyCounter: OrdinaryCounter | undefined
  return (text, reuse, cancelled, cancellationBytes) => {
    lazyCounter ??= createOrdinaryCounter(fallbackEngine(), null)
    return lazyCounter(text, reuse, cancelled, cancellationBytes)
  }
}

function countWithNativePieceBatch(
  text: string,
  pattern: RegExp,
  operator: NativeTokenizerOperatorInstance,
  reuse: ReusePiece,
  cancelled: () => void,
  cancellationBytes: Uint8Array | undefined,
): number {
  if (reuse.peek !== undefined && reuse.store !== undefined) {
    let count = 0
    const misses: string[] = []
    const missMultiplicity = new Map<string, number>()
    for (const match of text.matchAll(pattern)) {
      cancelled()
      const pieceText = match[0]
      const hit = reuse.peek(pieceText)
      if (hit !== undefined) {
        count += hit
        continue
      }
      const seen = missMultiplicity.get(pieceText)
      if (seen === undefined) {
        misses.push(pieceText)
        missMultiplicity.set(pieceText, 1)
      } else {
        missMultiplicity.set(pieceText, seen + 1)
      }
    }
    if (misses.length > 0) {
      cancelled()
      const computed = operator.countPieces(misses, cancellationBytes)
      for (let index = 0; index < misses.length; index += 1) {
        const pieceText = misses[index]!
        const tokens = computed[index]!
        const mult = missMultiplicity.get(pieceText) ?? 1
        reuse.store(pieceText, tokens)
        for (let extra = 1; extra < mult; extra += 1) {
          reuse.peek(pieceText)
        }
        count += tokens * mult
      }
    }
    return count
  }
  let count = 0
  for (const match of text.matchAll(pattern)) {
    cancelled()
    const pieceText = match[0]
    count += reuse({
      text: pieceText,
      calculate: () => operator.countPiece(pieceText, cancellationBytes),
    })
  }
  return count
}

function pinEngine(engine: unknown): PinnedEngine {
  const known = typeof engine === 'object' && engine !== null ? pinned.get(engine) : undefined
  if (known !== undefined) return known
  const created: PinnedEngine = {
    snapshot: snapshotPinnedEngine(engine),
    pattern: undefined,
    nativeOperator: undefined,
  }
  if (typeof engine === 'object' && engine !== null) pinned.set(engine, created)
  return created
}

function nativeOperatorOf(
  pinnedEngine: PinnedEngine,
  binding: NativeTokenizerBinding | null,
): NativeTokenizerOperatorInstance | null {
  if (binding === null) return null
  if (pinnedEngine.nativeOperator !== undefined) return pinnedEngine.nativeOperator
  const { snapshot } = pinnedEngine
  try {
    pinnedEngine.nativeOperator = new binding.NativeTokenizerOperator(
      snapshot.pattern,
      snapshot.flatBytes,
      snapshot.lengths,
      snapshot.ranks,
    )
  } catch {
    pinnedEngine.nativeOperator = null
  }
  return pinnedEngine.nativeOperator
}

function countOrdinary(
  pinnedEngine: PinnedEngine,
  binding: NativeTokenizerBinding | null,
  text: string,
  reuse: ReusePiece | undefined,
  cancelled: () => void,
  cancellationBytes: Uint8Array | undefined,
): number {
  if (text === '') return 0
  const snapshot = pinnedEngine.snapshot
  const nativeOp = nativeOperatorOf(pinnedEngine, binding)
  if (nativeOp !== null) {
    if (reuse === undefined) {
      cancelled()
      return Number(nativeOp.countOrdinaryText(text, cancellationBytes))
    }
    const pattern = (pinnedEngine.pattern ??= new RegExp(snapshot.pattern, 'ug'))
    pattern.lastIndex = 0
    return countWithNativePieceBatch(text, pattern, nativeOp, reuse, cancelled, cancellationBytes)
  }
  const pattern = (pinnedEngine.pattern ??= new RegExp(snapshot.pattern, 'ug'))
  pattern.lastIndex = 0
  let count = 0
  for (const match of text.matchAll(pattern)) {
    cancelled()
    const calculate = () => countPiece(snapshot, encoder.encode(match[0]), cancelled)
    count += reuse === undefined ? calculate() : reuse({ text: match[0], calculate })
  }
  return count
}

function countPiece(snapshot: EngineSnapshot, bytes: Uint8Array, cancelled: () => void): number {
  if (snapshot.lookup(bytes, 0, bytes.length) !== undefined || bytes.length === 1) return 1
  if (bytes.length === 0) return 0
  const state = newMergeState(bytes.length, cancelled)
  for (let part = state.head; part !== undefined; part = part.next) {
    cancelled()
    enqueuePair(snapshot, bytes, state, part)
  }
  for (let edge = heapPop(state.heap); edge !== undefined; edge = heapPop(state.heap)) {
    cancelled()
    if (!isCurrent(edge)) continue
    mergeEdge(edge)
    enqueuePair(snapshot, bytes, state, edge.left.previous)
    enqueuePair(snapshot, bytes, state, edge.left)
  }
  let count = 0
  for (let part = state.head; part !== undefined; part = part.next) {
    cancelled()
    if (snapshot.lookup(bytes, part.start, part.end) !== undefined) count++
  }
  return count
}

function newMergeState(length: number, cancelled: () => void): MergeState {
  const state: MergeState = { head: undefined, heap: [] }
  let previous: Part | undefined
  for (let start = 0; start < length; start++) {
    cancelled()
    const part: Part = { start, end: start + 1, previous, next: undefined, epoch: 0, alive: true }
    if (previous === undefined) state.head = part
    else previous.next = part
    previous = part
  }
  return state
}

function enqueuePair(
  snapshot: EngineSnapshot,
  bytes: Uint8Array,
  state: MergeState,
  left: Part | undefined,
): void {
  const right = left?.next
  if (left === undefined || right === undefined) return
  const rank = snapshot.lookup(bytes, left.start, right.end)
  if (rank === undefined) return
  heapPush(state.heap, { left, right, leftEpoch: left.epoch, rightEpoch: right.epoch, rank })
}

function isCurrent(edge: Edge): boolean {
  return (
    edge.left.alive &&
    edge.right.alive &&
    edge.left.next === edge.right &&
    edge.left.epoch === edge.leftEpoch &&
    edge.right.epoch === edge.rightEpoch
  )
}

function mergeEdge({ left, right }: Edge): void {
  left.end = right.end
  left.epoch++
  right.alive = false
  right.epoch++
  left.next = right.next
  if (right.next !== undefined) right.next.previous = left
}

function earlier(a: Edge, b: Edge): boolean {
  return a.rank < b.rank || (a.rank === b.rank && a.left.start < b.left.start)
}

function heapPush(heap: Edge[], edge: Edge): void {
  let index = heap.length
  heap.push(edge)
  while (index > 0) {
    const parentIndex = Math.floor((index - 1) / 2)
    const parent = heap[parentIndex]
    if (parent === undefined || !earlier(edge, parent)) break
    heap[index] = parent
    index = parentIndex
  }
  heap[index] = edge
}

function heapPop(heap: Edge[]): Edge | undefined {
  const first = heap[0]
  const last = heap.pop()
  if (last === undefined || heap.length === 0) return first
  let index = 0
  while (true) {
    const leftIndex = index * 2 + 1
    const left = heap[leftIndex]
    if (left === undefined) break
    const right = heap[leftIndex + 1]
    const childIndex = right !== undefined && earlier(right, left) ? leftIndex + 1 : leftIndex
    const child = heap[childIndex]
    if (child === undefined || !earlier(child, last)) break
    heap[index] = child
    index = childIndex
  }
  heap[index] = last
  return first
}
