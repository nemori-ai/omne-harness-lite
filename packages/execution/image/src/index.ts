import { decodeRaster, encodeRaster, type RasterTarget } from './adapter.ts'
import { readContainer } from './container.ts'

declare const imageBudgetBrand: unique symbol

export const IMAGE_FORMATS = ['png', 'jpeg', 'webp'] as const

export type ImageFormat = (typeof IMAGE_FORMATS)[number]

export type ImageMediaType = `image/${ImageFormat}`

export interface BudgetInput {
  readonly formats: readonly ImageMediaType[]
  readonly maxWidth: number
  readonly maxHeight: number
  readonly maxDecodedBytes: number
  readonly maxConcurrentDecodes: number
  readonly maxInFlightBytes: number
}

export type BudgetRejectReason =
  | 'formats'
  | 'max-width'
  | 'max-height'
  | 'max-decoded-bytes'
  | 'max-concurrent'
  | 'max-in-flight-bytes'

export interface ImageBudget {
  readonly [imageBudgetBrand]: true
  heldReservation(): { readonly count: number; readonly bytes: number }
}

export type BudgetResult =
  | { readonly kind: 'budget'; readonly budget: ImageBudget }
  | { readonly kind: 'rejected'; readonly reason: BudgetRejectReason }

export type ImageRejectReason =
  | 'empty'
  | 'truncated'
  | 'not-image'
  | 'format'
  | 'multi-frame'
  | 'width'
  | 'height'
  | 'decoded-bytes'
  | 'in-flight-bytes'
  | 'decode'

export interface ImageDeclaration {
  readonly mediaType: ImageMediaType
  readonly orientedWidth: number
  readonly orientedHeight: number
  readonly trusted: false
}

/** A target size comes as a pair, no larger than the picture; quality is 1 to 100, for the lossy formats. */
export interface EncodeRequest {
  readonly format: ImageFormat
  readonly width?: number
  readonly height?: number
  readonly quality?: number
}

export interface OpenImageHandle {
  readonly phase: 'open'
  encode(request: EncodeRequest): Promise<EncodeResult>
  close(): Promise<CloseResult>
}

export interface ClosedImageHandle {
  readonly phase: 'closed'
  readonly reservation: 'released'
  readonly nativeStop: 'not-proven'
  close(): Promise<ClosedImageHandle>
}

export type CloseResult =
  | { readonly kind: 'closed'; readonly handle: ClosedImageHandle }
  | { readonly kind: 'still-open'; readonly handle: OpenImageHandle }

export type EncodeResult =
  | {
      readonly kind: 'encoded'
      readonly mediaType: ImageMediaType
      readonly bytes: Uint8Array
      readonly orientation: 'absent'
      readonly exif: 'absent'
    }
  | { readonly kind: 'rejected'; readonly reason: 'closed' | 'encode' }

/** A caller that gave a signal stopped waiting for room before its picture was taken. */
export type OpenCancelled = { readonly kind: 'rejected'; readonly reason: 'cancelled' }

export type OpenResult =
  | { readonly kind: 'rejected'; readonly reason: ImageRejectReason }
  | {
      readonly kind: 'opened'
      readonly handle: OpenImageHandle
      readonly declaration: ImageDeclaration
      readonly verifiedBytes: Uint8Array
      /** Observed on the decoded pixels: no pixel lets anything through. */
      readonly opaque: boolean
    }

const mediaTypeByFormat = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
} as const satisfies Record<ImageFormat, ImageMediaType>

type Waiter = { readonly estimate: number; readonly admit: () => void }

type Pool = {
  readonly formats: readonly ImageMediaType[]
  readonly maxWidth: number
  readonly maxHeight: number
  readonly maxDecodedBytes: number
  readonly maxConcurrentDecodes: number
  readonly maxInFlightBytes: number
  count: number
  bytes: number
  readonly waiting: Waiter[]
}

const pools = new WeakMap<ImageBudget, Pool>()

function positive(value: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function formatsOf(
  input: readonly ImageMediaType[] | undefined,
): BudgetRejectReason | readonly ImageMediaType[] {
  if (!Array.isArray(input) || input.length === 0) return 'formats'
  const seen = new Set<ImageMediaType>()
  const formats: ImageMediaType[] = []
  for (const format of input) {
    if (!IMAGE_FORMATS.some(name => mediaTypeByFormat[name] === format) || seen.has(format))
      return 'formats'
    seen.add(format)
    formats.push(format)
  }
  return formats
}

export function imageBudget(input: BudgetInput): BudgetResult {
  const formats = formatsOf(input.formats)
  if (typeof formats === 'string') return { kind: 'rejected', reason: formats }
  if (!positive(input.maxWidth)) return { kind: 'rejected', reason: 'max-width' }
  if (!positive(input.maxHeight)) return { kind: 'rejected', reason: 'max-height' }
  if (!positive(input.maxDecodedBytes)) return { kind: 'rejected', reason: 'max-decoded-bytes' }
  if (!positive(input.maxConcurrentDecodes)) return { kind: 'rejected', reason: 'max-concurrent' }
  if (!positive(input.maxInFlightBytes)) return { kind: 'rejected', reason: 'max-in-flight-bytes' }
  const pool: Pool = {
    formats,
    maxWidth: input.maxWidth,
    maxHeight: input.maxHeight,
    maxDecodedBytes: input.maxDecodedBytes,
    maxConcurrentDecodes: input.maxConcurrentDecodes,
    maxInFlightBytes: input.maxInFlightBytes,
    count: 0,
    bytes: 0,
    waiting: [],
  }
  const budget = {
    heldReservation() {
      return { count: pool.count, bytes: pool.bytes }
    },
  } as ImageBudget
  pools.set(budget, pool)
  return { kind: 'budget', budget }
}

function orientedSize(
  width: number,
  height: number,
  orientation: number,
): { width: number; height: number } {
  if (orientation >= 5 && orientation <= 8) return { width: height, height: width }
  return { width, height }
}

function decodedBytes(width: number, height: number): number | undefined {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return undefined
  const pixels = width * height
  if (!Number.isSafeInteger(pixels)) return undefined
  const bytes = pixels * 4
  return Number.isSafeInteger(bytes) ? bytes : undefined
}

function overLimit(
  pool: Pool,
  width: number,
  height: number,
  estimate: number | undefined,
): ImageRejectReason | undefined {
  if (width > pool.maxWidth) return 'width'
  if (height > pool.maxHeight) return 'height'
  if (estimate === undefined) return 'decoded-bytes'
  if (estimate > pool.maxDecodedBytes) return 'decoded-bytes'
  if (estimate > pool.maxInFlightBytes) return 'in-flight-bytes'
  return undefined
}

const fits = (pool: Pool, estimate: number): boolean =>
  pool.count < pool.maxConcurrentDecodes && pool.bytes + estimate <= pool.maxInFlightBytes

function take(pool: Pool, estimate: number): void {
  pool.count += 1
  pool.bytes += estimate
}

/** Lets in the callers at the head of the line that fit now, in the order they came. */
function admitWaiting(pool: Pool): void {
  for (let head = pool.waiting[0]; head !== undefined && fits(pool, head.estimate);) {
    pool.waiting.shift()
    take(pool, head.estimate)
    head.admit()
    head = pool.waiting[0]
  }
}

/** Takes the room of the picture now, or once it fits; false when the caller stopped first. */
function room(
  pool: Pool,
  estimate: number,
  signal: AbortSignal | undefined,
): true | Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false)
  if (pool.waiting.length === 0 && fits(pool, estimate)) {
    take(pool, estimate)
    return true
  }
  return new Promise(resolve => {
    const stop = () => {
      const at = pool.waiting.indexOf(waiter)
      if (at < 0) return
      pool.waiting.splice(at, 1)
      admitWaiting(pool)
      resolve(false)
    }
    const waiter: Waiter = {
      estimate,
      admit: () => {
        signal?.removeEventListener('abort', stop)
        resolve(true)
      },
    }
    pool.waiting.push(waiter)
    signal?.addEventListener('abort', stop, { once: true })
  })
}

const within = (value: number, most: number): boolean =>
  Number.isInteger(value) && value >= 1 && value <= most

function targetOf(request: EncodeRequest, width: number, height: number): RasterTarget | undefined {
  const { quality } = request
  if (quality !== undefined && !within(quality, 100)) return undefined
  if (request.width === undefined && request.height === undefined) return { width, height, quality }
  if (request.width === undefined || request.height === undefined) return undefined
  if (!within(request.width, width) || !within(request.height, height)) return undefined
  return { width: request.width, height: request.height, quality }
}

function isOpaque(raster: Buffer): boolean {
  for (let at = 3; at < raster.length; at += 4) if (raster[at] !== 255) return false
  return true
}

function reject(reason: ImageRejectReason): OpenResult {
  return { kind: 'rejected', reason }
}

type OpenInput = { readonly bytes: Uint8Array; readonly budget: ImageBudget }

/** Opens a picture within its budget; with every decode taken it waits its turn, as long as the signal lets it. */
export function open(input: OpenInput): Promise<OpenResult>
export function open(
  input: OpenInput & { readonly signal: AbortSignal },
): Promise<OpenResult | OpenCancelled>
export function open(
  input: OpenInput & { readonly signal?: AbortSignal },
): Promise<OpenResult | OpenCancelled> {
  const pool = pools.get(input.budget)
  if (pool === undefined) return Promise.resolve(reject('decode'))
  const bytes = new Uint8Array(input.bytes)
  const container = readContainer(bytes)
  if (typeof container === 'string') return Promise.resolve(reject(container))
  const mediaType = mediaTypeByFormat[container.format]
  if (!pool.formats.includes(mediaType)) return Promise.resolve(reject('format'))
  const oriented = orientedSize(container.width, container.height, container.orientation)
  const estimate = decodedBytes(oriented.width, oriented.height)
  const reason = overLimit(pool, oriented.width, oriented.height, estimate)
  if (reason !== undefined || estimate === undefined)
    return Promise.resolve(reject(reason ?? 'decoded-bytes'))
  const decode = () => finishOpen(bytes, pool, mediaType, oriented.width, oriented.height, estimate)
  const taken = room(pool, estimate, input.signal)
  if (taken === true) return decode()
  return taken.then((admitted): Promise<OpenResult | OpenCancelled> | OpenCancelled =>
    admitted ? decode() : CANCELLED,
  )
}

const CANCELLED: OpenCancelled = Object.freeze({ kind: 'rejected', reason: 'cancelled' })

async function finishOpen(
  bytes: Uint8Array,
  pool: Pool,
  mediaType: ImageMediaType,
  width: number,
  height: number,
  estimate: number,
): Promise<OpenResult> {
  const decoded = await decodeRaster(bytes, width, height, estimate)
  if (decoded === undefined) {
    release(pool, estimate)
    return reject('decode')
  }
  return {
    kind: 'opened',
    ...createHandle(pool, decoded, width, height, estimate, mediaType, bytes),
    opaque: isOpaque(decoded),
  }
}

function release(pool: Pool, estimate: number): void {
  pool.count -= 1
  pool.bytes -= estimate
  admitWaiting(pool)
}

function createHandle(
  pool: Pool,
  raster: Buffer,
  width: number,
  height: number,
  estimate: number,
  mediaType: ImageMediaType,
  bytes: Uint8Array,
): { handle: OpenImageHandle; declaration: ImageDeclaration; verifiedBytes: Uint8Array } {
  let pixels: Buffer | null = raster
  let closed: ClosedImageHandle | undefined
  let encoding = 0
  const handle: OpenImageHandle = {
    phase: 'open',
    async encode(request) {
      const format = request.format
      if (closed !== undefined || pixels === null) return { kind: 'rejected', reason: 'closed' }
      const target = targetOf(request, width, height)
      if (!IMAGE_FORMATS.includes(format) || target === undefined)
        return { kind: 'rejected', reason: 'encode' }
      encoding += 1
      try {
        const encoded = await encodeRaster(pixels, width, height, format, target)
        if (encoded === undefined) return { kind: 'rejected', reason: 'encode' }
        return {
          kind: 'encoded',
          mediaType: mediaTypeByFormat[format],
          bytes: encoded.bytes,
          orientation: 'absent',
          exif: 'absent',
        }
      } finally {
        encoding -= 1
      }
    },
    async close() {
      if (closed !== undefined) return { kind: 'closed', handle: closed }
      if (pixels === null || encoding > 0) return { kind: 'still-open', handle }
      pixels = null
      release(pool, estimate)
      const settled: ClosedImageHandle = {
        phase: 'closed',
        reservation: 'released',
        nativeStop: 'not-proven',
        close() {
          return Promise.resolve(settled)
        },
      }
      closed = settled
      return { kind: 'closed', handle: settled }
    },
  }
  return {
    handle,
    declaration: { mediaType, orientedWidth: width, orientedHeight: height, trusted: false },
    verifiedBytes: bytes,
  }
}
