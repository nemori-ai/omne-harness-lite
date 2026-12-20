import { readFileSync } from 'node:fs'
import type { TreeNode } from '@omne-harness/browser'
import type { OutlineItem } from '@omne-harness/execution-environment-contract'

/** Raw CDP AXTree frame decoder port backed by zero-copy Rust WASM when configured. */
export type RawCdpAxTreeDecoder = Readonly<{
  decodeTree(rawJsonUtf8: Uint8Array, passwords: ReadonlySet<number>): readonly TreeNode[] | null
  outlineDirect?(
    rawJsonUtf8: Uint8Array,
    refPrefix: string,
    budget: number,
  ): { readonly items: readonly OutlineItem[]; readonly more: number } | null
}>

type WasmExports = {
  readonly memory: { readonly buffer: ArrayBuffer }
  readonly alloc: (len: number) => number
  readonly dealloc: (ptr: number, len: number) => void
  readonly result_ptr: () => number
  readonly result_len: () => number
  readonly op_tree_cdp_json?: (ptr: number, len: number) => number
  readonly op_outline_cdp_json?: (
    ptr: number,
    len: number,
    pfxPtr: number,
    pfxLen: number,
    budget: number,
  ) => number
  readonly op_outline_items_cdp_json?: (
    ptr: number,
    len: number,
    pfxPtr: number,
    pfxLen: number,
    budget: number,
  ) => number
}

type WasmGlobal = {
  readonly Module: new (bytes: Uint8Array) => unknown
  readonly Instance: new (mod: unknown) => { readonly exports: unknown }
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

let activeDecoder: RawCdpAxTreeDecoder | null = null

export function setRawCdpAxTreeDecoder(next: RawCdpAxTreeDecoder | null): () => void {
  const prev = activeDecoder
  activeDecoder = next
  return () => {
    activeDecoder = prev
  }
}

export const currentRawCdpAxTreeDecoder = (): RawCdpAxTreeDecoder | null => activeDecoder

/** Load the compiled Rust WASM zero-copy CDP AXTree operator (`op_tree_cdp_json`). */
export function createWasmCdpAxTreeDecoder(wasmPath: string): RawCdpAxTreeDecoder {
  const wasm = (globalThis as unknown as { readonly WebAssembly?: WasmGlobal }).WebAssembly
  if (wasm === undefined) throw new Error('WebAssembly is not available in this runtime')
  const bytes = readFileSync(wasmPath)
  const mod = new wasm.Module(bytes)
  const instance = new wasm.Instance(mod)
  const exp = instance.exports as WasmExports
  if (typeof exp.op_tree_cdp_json !== 'function')
    throw new Error(`WASM module at ${wasmPath} does not export op_tree_cdp_json`)
  const opTree = exp.op_tree_cdp_json
  const opOutlineItems = exp.op_outline_items_cdp_json
  return {
    ...(opOutlineItems === undefined
      ? {}
      : {
          outlineDirect(rawJsonUtf8: Uint8Array, refPrefix: string, budget: number) {
            const pfxBytes = encoder.encode(refPrefix)
            const ptr = exp.alloc(rawJsonUtf8.byteLength)
            const pfxPtr = exp.alloc(pfxBytes.byteLength)
            try {
              new Uint8Array(exp.memory.buffer, ptr, rawJsonUtf8.byteLength).set(rawJsonUtf8)
              new Uint8Array(exp.memory.buffer, pfxPtr, pfxBytes.byteLength).set(pfxBytes)
              const outLen = opOutlineItems(
                ptr,
                rawJsonUtf8.byteLength,
                pfxPtr,
                pfxBytes.byteLength,
                budget,
              )
              const outPtr = exp.result_ptr()
              const text = decoder.decode(new Uint8Array(exp.memory.buffer, outPtr, outLen))
              const nl = text.indexOf('\n')
              const head = nl < 0 ? text : text.slice(0, nl)
              const more = Number(head)
              if (!Number.isFinite(more)) return null
              const items: OutlineItem[] = []
              if (nl >= 0) {
                for (const line of text.slice(nl + 1).split('\n')) {
                  if (line.length === 0) continue
                  const [id, role, name, statesRaw] = line.split('\t')
                  if (id === undefined || role === undefined) continue
                  items.push({
                    ref: `${refPrefix}${id}`,
                    role,
                    name: name ?? '',
                    states:
                      statesRaw === undefined || statesRaw.length === 0 ? [] : statesRaw.split(','),
                  })
                }
              }
              return { items, more }
            } finally {
              exp.dealloc(ptr, rawJsonUtf8.byteLength)
              exp.dealloc(pfxPtr, pfxBytes.byteLength)
            }
          },
        }),
    decodeTree(rawJsonUtf8, passwords) {
      const ptr = exp.alloc(rawJsonUtf8.byteLength)
      try {
        new Uint8Array(exp.memory.buffer, ptr, rawJsonUtf8.byteLength).set(rawJsonUtf8)
        const outLen = opTree(ptr, rawJsonUtf8.byteLength)
        const outPtr = exp.result_ptr()
        const text = decoder.decode(new Uint8Array(exp.memory.buffer, outPtr, outLen))
        if (text.length === 0) return []
        const nodes: TreeNode[] = []
        for (const line of text.split('\n')) {
          if (line.length === 0) continue
          const parts = line.split('\t')
          const node = Number(parts[0] ?? '0')
          const role = parts[1] ?? ''
          const name = parts[2] ?? ''
          const statesRaw = parts[3] ?? ''
          const hasValue = parts[4] === '1'
          const value = hasValue ? (parts[5] ?? '') : null
          const masked = parts[6] === '1'
          const parentRaw = Number(parts[7] ?? '-1')
          nodes.push({
            node,
            role,
            name,
            states: statesRaw.length === 0 ? [] : statesRaw.split(','),
            value,
            secret: passwords.has(node) || masked,
            parent: parentRaw < 0 ? null : parentRaw,
          })
        }
        return nodes
      } finally {
        exp.dealloc(ptr, rawJsonUtf8.byteLength)
      }
    },
  }
}

export const utf8BytesOf = (text: string): Uint8Array => encoder.encode(text)
