import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { createTokenizer } from './tokenizer.ts'

/** Turns a text into numbers by looking its tokens up in a table and taking their middle: no network is run. */
export type TableModel = Readonly<{
  dimensions: number
  /** Of length one, or all zeros for a text without a token. */
  vectorOf(text: string): Float32Array
}>

type Tensor = Readonly<{ dtype: string; shape: readonly number[]; data_offsets: readonly number[] }>

/** Rows of the table kept at hand. A few words make up most of what is said, and the system keeps the file near. */
const KEPT_ROWS = 8192

/** The one table of a safetensors file, a header that says where it lies, then its rows: each is read when it is asked for. */
function openTable(file: string) {
  const descriptor = openSync(file, 'r')
  const size = Buffer.alloc(8)
  readSync(descriptor, size, 0, 8, 0)
  const header = Buffer.alloc(Number(size.readBigUInt64LE()))
  readSync(descriptor, header, 0, header.length, 8)
  const { embeddings } = JSON.parse(header.toString('utf8')) as { embeddings?: Tensor }
  const [count, dimensions] = embeddings?.shape ?? []
  if (embeddings?.dtype !== 'I8' || count === undefined || dimensions === undefined)
    throw new Error('the table of the model is not one of small whole numbers')
  const from = 8 + header.length + embeddings.data_offsets[0]!
  if (fstatSync(descriptor).size < from + count * dimensions)
    throw new Error('the table of the model is cut short')
  const kept = new Int8Array(KEPT_ROWS * dimensions)
  const holds = new Int32Array(KEPT_ROWS).fill(-1)
  return {
    dimensions,
    kept,
    /** Where in `kept` the row lies until the next is asked for. */
    placeOf(row: number): number {
      const place = row % KEPT_ROWS
      if (holds[place] !== row) {
        readSync(descriptor, kept, place * dimensions, dimensions, from + row * dimensions)
        holds[place] = row
      }
      return place * dimensions
    },
  }
}

const PART = 256 * 1024

const partsOf = (file: string): Iterable<string> => ({
  *[Symbol.iterator]() {
    const descriptor = openSync(file, 'r')
    try {
      const part = Buffer.alloc(PART)
      const decoder = new TextDecoder()
      for (let got = readSync(descriptor, part); got > 0; got = readSync(descriptor, part))
        yield decoder.decode(part.subarray(0, got), { stream: true })
    } finally {
      closeSync(descriptor)
    }
  },
})

/** How far into a text its tokens are read: what a piece holds is well below it. */
const MOST_TOKENS = 512

export function openTableModel(directory: string): TableModel {
  const tokensOf = createTokenizer(partsOf(join(directory, 'tokenizer.json')))
  const { kept, dimensions, placeOf } = openTable(join(directory, 'model.safetensors'))
  return {
    dimensions,
    vectorOf(text) {
      const vector = new Float32Array(dimensions)
      for (const token of tokensOf(text, MOST_TOKENS)) {
        const start = placeOf(token)
        for (let at = 0; at < dimensions; at += 1) vector[at]! += kept[start + at]!
      }
      let square = 0
      for (const value of vector) square += value * value
      const length = Math.sqrt(square)
      if (length > 0) for (let at = 0; at < dimensions; at += 1) vector[at]! /= length
      return vector
    },
  }
}
