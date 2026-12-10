import { describe, expect, it } from 'vitest'
import {
  FILE_SUFFIXES,
  MODULE_HEAD_BYTES,
  MODULE_SUFFIXES,
  judgePackage,
  moduleFault,
  type PackageFile,
  type PluginManifest,
} from '@omne-harness/plugin-protocol'

const file = (path: string): PackageFile => ({ path, digest: `d:${path}` })
const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values)
const text = (words: string): Uint8Array => new TextEncoder().encode(words)

// A module of one function that adds two numbers: the first four bytes are the mark every module begins with.
const MODULE = bytes(
  0,
  0x61,
  0x73,
  0x6d,
  1,
  0,
  0,
  0,
  1,
  7,
  1,
  0x60,
  2,
  0x7f,
  0x7f,
  1,
  0x7f,
  3,
  2,
  1,
  0,
)
const WAT = text('(module (func (export "add") (param i32 i32) (result i32)))')

const kit = (): PluginManifest => ({
  schema: 1,
  name: 'kit',
  summary: 'A kit with a module.',
  client: {
    members: [
      { point: 'shell.part-render', key: 'session.header', module: 'head.js', export: 'head' },
    ],
  },
})
const FILES = [file('plugin.json'), file('head.js'), file('kernel.wasm')]

describe('a package may carry a WebAssembly module', () => {
  it('carries the kinds it carried before and `.wasm`', () => {
    expect(FILE_SUFFIXES).toEqual(['.js', '.css', '.json', '.wasm'])
    expect(MODULE_SUFFIXES).toEqual(['.wasm'])
    expect(judgePackage(kit(), FILES)).toEqual({ ok: true })
  })

  it('a file whose name says module and begins with the mark is a module', () => {
    expect(moduleFault('kernel.wasm', MODULE)).toBeNull()
  })

  it('a file whose name says module and begins otherwise is refused, and the reason names the file', () => {
    expect(moduleFault('kernel.wasm', WAT)).toBe(
      'the file kernel.wasm is not the module its name says',
    )
    expect(moduleFault('kernel.wasm', bytes(0, 0x61, 0x73, 0x6e, 1, 0, 0, 0))).toBe(
      'the file kernel.wasm is not the module its name says',
    )
    expect(moduleFault('kernel.wasm', bytes(0, 0x61, 0x73))).toBe(
      'the file kernel.wasm is not the module its name says',
    )
    expect(moduleFault('kernel.wasm', bytes())).toBe(
      'the file kernel.wasm is not the module its name says',
    )
  })

  it('a file that is no module by its name is not judged here', () => {
    expect(moduleFault('head.js', WAT)).toBeNull()
    expect(moduleFault('art/sea.webp', bytes(0x52, 0x49, 0x46, 0x46))).toBeNull()
  })

  it('reads as many bytes as the mark is long', () => {
    expect(MODULE_HEAD_BYTES).toBe(4)
    expect(moduleFault('kernel.wasm', MODULE.subarray(0, MODULE_HEAD_BYTES))).toBeNull()
  })
})
