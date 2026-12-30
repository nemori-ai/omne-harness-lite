import { closeSync, openSync, readFileSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { createTokenizer, type TokenizerFile } from './tokenizer.ts'

/** Turns a text into numbers by looking its tokens up in a table and taking their middle: no network is run. */
export type TableModel = Readonly<{
  dimensions: number
  /** Of length one, or all zeros for a text without a token. */
  vectorOf(text: string): Float32Array
}>

type Tensor = Readonly<{ dtype: string; shape: readonly number[]; data_offsets: readonly number[] }>

/** The one table of a safetensors file: a header that says where it lies, then its rows. */
function readTable(file: string): Readonly<{ rows: Int8Array; dimensions: number }> {
  const descriptor = openSync(file, 'r')
  try {
    const size = Buffer.alloc(8)
    readSync(descriptor, size, 0, 8, 0)
    const header = Buffer.alloc(Number(size.readBigUInt64LE()))
    readSync(descriptor, header, 0, header.length, 8)
    const { embeddings } = JSON.parse(header.toString('utf8')) as { embeddings?: Tensor }
    const [count, dimensions] = embeddings?.shape ?? []
    if (embeddings?.dtype !== 'I8' || count === undefined || dimensions === undefined)
      throw new Error('the table of the model is not one of small whole numbers')
    const rows = new Int8Array(count * dimensions)
    const from = 8 + header.length + embeddings.data_offsets[0]!
    for (let read = 0; read < rows.length;) {
      const got = readSync(descriptor, rows, read, rows.length - read, from + read)
      if (got === 0) throw new Error('the table of the model is cut short')
      read += got
    }
    return { rows, dimensions }
  } finally {
    closeSync(descriptor)
  }
}

/** How far into a text its tokens are read: what a piece holds is well below it. */
const MOST_TOKENS = 512

export function openTableModel(directory: string): TableModel {
  const tokensOf = createTokenizer(
    JSON.parse(readFileSync(join(directory, 'tokenizer.json'), 'utf8')) as TokenizerFile,
  )
  const { rows, dimensions } = readTable(join(directory, 'model.safetensors'))
  return {
    dimensions,
    vectorOf(text) {
      const vector = new Float32Array(dimensions)
      for (const token of tokensOf(text, MOST_TOKENS)) {
        const start = token * dimensions
        for (let at = 0; at < dimensions; at += 1) vector[at]! += rows[start + at]!
      }
      let square = 0
      for (const value of vector) square += value * value
      const length = Math.sqrt(square)
      if (length > 0) for (let at = 0; at < dimensions; at += 1) vector[at]! /= length
      return vector
    },
  }
}
