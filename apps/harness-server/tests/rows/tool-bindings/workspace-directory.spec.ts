import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PackageReadFailure, digestBytes, type PackageReader } from '@omne-harness/assets'
import { directoryIn, placeIn } from '../../../src/rows/tool-bindings/workspace-directory.ts'

const encoder = new TextEncoder()
const unlimited = {}

function workspace(files: Readonly<Record<string, string>>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'workspace-directory-')))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, 'pkg', path, '..'), { recursive: true })
    writeFileSync(join(root, 'pkg', path), text)
  }
  return { root, working: { path: root, files: unlimited } }
}

async function text(parts: AsyncIterable<Uint8Array>): Promise<string> {
  let read = ''
  for await (const part of parts) read += new TextDecoder().decode(part)
  return read
}

async function failureOf(parts: AsyncIterable<Uint8Array>): Promise<unknown> {
  try {
    await text(parts)
    return undefined
  } catch (error) {
    return error instanceof PackageReadFailure ? error.failure : error
  }
}

describe('a workspace directory read as a package streams its files', () => {
  it('a whole file and a range of it; changed bytes end the whole read with material-unavailable', async () => {
    const { root, working } = workspace({ 'a/b.txt': 'hello world' })
    const reader = await directoryIn(working, 'pkg')
    if (typeof reader === 'string') throw new Error(reader)
    const digest = digestBytes(encoder.encode('hello world'))
    expect(await text(reader.stream!('a/b.txt', digest))).toBe('hello world')
    expect(await text(reader.stream!('a/b.txt', digest, { offset: 6, length: 99 }))).toBe('world')
    writeFileSync(join(root, 'pkg', 'a', 'b.txt'), 'HELLO WORLD')
    expect(await failureOf(reader.stream!('a/b.txt', digest))).toBe('material-unavailable')
  })

  it.each(['../x', '/abs', 'a/../b.txt', 'missing.txt'])(
    'a path %j that is not a file of the package ends with entry-not-found',
    async path => {
      const { root, working } = workspace({ 'a/b.txt': 'x' })
      // Real files with the expected bytes where an unchecked path would land, so only the path
      // check, not a missing file, can end the read.
      writeFileSync(join(root, 'x'), 'x')
      writeFileSync(join(root, 'pkg', 'b.txt'), 'x')
      const reader = await directoryIn(working, 'pkg')
      if (typeof reader === 'string') throw new Error(reader)
      expect(await failureOf(reader.stream!(path, digestBytes(encoder.encode('x'))))).toBe(
        'entry-not-found',
      )
    },
  )
})

describe('export writes a package into a workspace directory part by part', () => {
  it('reads each file as a stream, never whole', async () => {
    const { root, working } = workspace({})
    const files = { 'SKILL.md': 'one', 'dir/run.sh': 'two' }
    const from: PackageReader = {
      async manifest() {
        const entries = Object.entries(files).map(([path, body]) => ({
          path,
          bytes: encoder.encode(body).byteLength,
          digest: digestBytes(encoder.encode(body)),
        }))
        return { ok: { entries } }
      },
      async open() {
        throw new Error('read whole')
      },
      async *stream(path) {
        yield encoder.encode(files[path as keyof typeof files])
      },
    }
    expect(await placeIn(working, 'out', from)).toEqual({ kind: 'written', files: 2, bytes: 6 })
    expect(readFileSync(join(root, 'out', 'dir', 'run.sh'), 'utf8')).toBe('two')
  })

  it('writes nothing into a directory left out of the writes of the call', async () => {
    const { root, working } = workspace({})
    const except = { write: [{ root: join(root, 'ref'), below: 'deepest' as const }] }
    const from: PackageReader = {
      manifest: async () => {
        throw new Error('asked for what it would write')
      },
      open: async () => ({ failure: 'entry-not-found' }),
    }
    for (const files of [{ write: root, except }, { except }])
      expect(await placeIn({ ...working, files }, 'ref/out', from)).toEqual({ kind: 'outside' })
  })
})
