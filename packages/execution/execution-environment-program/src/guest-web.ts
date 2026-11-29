/** Evaluated in each unit after the two libraries: Blob, the WHATWG streams and the compression streams, as globals; the libraries' own names are taken away. */
export const GUEST_WEB = String.raw`(() => {
  const streams = globalThis.WebStreamsPolyfill
  const zip = globalThis.fflate
  delete globalThis.WebStreamsPolyfill
  delete globalThis.fflate
  const define = (name, value) =>
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true, enumerable: false })
  for (const name of [
    'ReadableStream', 'ReadableStreamDefaultReader', 'ReadableStreamBYOBReader', 'ReadableStreamDefaultController',
    'ReadableByteStreamController', 'ReadableStreamBYOBRequest', 'WritableStream', 'WritableStreamDefaultWriter',
    'WritableStreamDefaultController', 'TransformStream', 'TransformStreamDefaultController',
    'ByteLengthQueuingStrategy', 'CountQueuingStrategy',
  ])
    if (globalThis[name] === undefined && streams[name] !== undefined) define(name, streams[name])
  const encoder = new TextEncoder()
  const viewOf = (part, what) => {
    if (part instanceof ArrayBuffer) return new Uint8Array(part)
    if (ArrayBuffer.isView(part)) return new Uint8Array(part.buffer, part.byteOffset, part.byteLength)
    throw new TypeError(what + ' is not an ArrayBuffer or a view of one')
  }
  class Blob {
    #bytes
    #type
    constructor(parts = [], options = {}) {
      const chunks = []
      for (const part of parts)
        chunks.push(part instanceof Blob ? part.#bytes : typeof part === 'string' ? encoder.encode(part)
          : part instanceof ArrayBuffer || ArrayBuffer.isView(part) ? viewOf(part, 'a part') : encoder.encode(String(part)))
      let size = 0
      for (const chunk of chunks) size += chunk.length
      const bytes = new Uint8Array(size)
      let at = 0
      for (const chunk of chunks) {
        bytes.set(chunk, at)
        at += chunk.length
      }
      this.#bytes = bytes
      const type = options.type === undefined ? '' : String(options.type)
      this.#type = /^[\x20-\x7e]*$/.test(type) ? type.toLowerCase() : ''
    }
    get size() { return this.#bytes.length }
    get type() { return this.#type }
    get [Symbol.toStringTag]() { return 'Blob' }
    slice(start = 0, end = this.#bytes.length, type = '') {
      const n = this.#bytes.length
      const from = start < 0 ? Math.max(n + start, 0) : Math.min(start, n)
      const to = end < 0 ? Math.max(n + end, 0) : Math.min(end, n)
      return new Blob([this.#bytes.subarray(from, Math.max(from, to))], { type })
    }
    async arrayBuffer() { return this.#bytes.slice().buffer }
    async bytes() { return this.#bytes.slice() }
    async text() { return new TextDecoder().decode(this.#bytes) }
    stream() {
      const bytes = this.#bytes
      return new ReadableStream({ start(controller) {
        if (bytes.length > 0) controller.enqueue(bytes.slice())
        controller.close()
      } })
    }
  }
  const FORMATS = { gzip: ['Gzip', 'Gunzip'], deflate: ['Zlib', 'Unzlib'], 'deflate-raw': ['Deflate', 'Inflate'] }
  const flow = (side, format) => {
    const pair = Object.hasOwn(FORMATS, format) ? FORMATS[format] : undefined
    if (pair === undefined) throw new TypeError('Unsupported compression format: ' + String(format))
    let engine
    return new TransformStream({
      start(controller) {
        engine = new zip[pair[side]](chunk => { if (chunk.length > 0) controller.enqueue(chunk) })
      },
      transform(chunk) { engine.push(viewOf(chunk, 'a chunk').slice(), false) },
      flush() { engine.push(new Uint8Array(0), true) },
    })
  }
  class CompressionStream {
    constructor(format) { const through = flow(0, format); this.readable = through.readable; this.writable = through.writable }
  }
  class DecompressionStream {
    constructor(format) { const through = flow(1, format); this.readable = through.readable; this.writable = through.writable }
  }
  define('Blob', Blob)
  define('CompressionStream', CompressionStream)
  define('DecompressionStream', DecompressionStream)
})()`
