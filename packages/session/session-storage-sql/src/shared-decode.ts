import { createHash } from 'node:crypto'
import { HeldOnce } from '@omne-harness/canonical-json/record'
import type { JsonValue } from '@omne-harness/sql-contract'
import { decodeRecord, isRecord } from './codec.ts'

const LEAST_SHARED_CHARACTERS = 1024

type Part = Readonly<{ value: unknown; text: string; size: number }>

const sizeOf = (parts: readonly Part[]): number => parts.reduce((sum, part) => sum + part.size, 0)

function whole(value: unknown, text: string): Part {
  return { value, text, size: text.length }
}

/** Decodes as `decodeValue` does, frozen through, with one object for all parts whose stored text is the same. */
export class SharedDecoding {
  readonly #held = new HeldOnce()

  get size(): number {
    return this.#held.size
  }

  decode(value: JsonValue): unknown {
    return this.#part(value).value
  }

  #part(value: JsonValue): Part {
    if (Array.isArray(value)) {
      const parts = value.map(item => this.#part(item))
      return this.#once(
        parts.map(part => part.value),
        `[${parts.map(part => part.text).join()}]`,
        sizeOf(parts),
      )
    }
    if (!isRecord(value)) return whole(value, JSON.stringify(value))
    const parts: Part[] = []
    const record = decodeRecord(value, member => {
      const part = this.#part(member)
      parts.push(part)
      return part.value
    })
    const keys = Object.keys(value)
    if (parts.length !== keys.length) return whole(Object.freeze(record), JSON.stringify(value))
    const text = keys.map((key, at) => `${JSON.stringify(key)}:${parts[at]!.text}`).join()
    return this.#once(record as object, `{${text}}`, sizeOf(parts))
  }

  #once(made: object, text: string, inside: number): Part {
    const size = Math.max(text.length, inside)
    if (size < LEAST_SHARED_CHARACTERS) return { value: Object.freeze(made), text, size }
    const digest = createHash('sha256').update(text).digest('base64')
    // No JSON text begins with this mark, so a part named by its digest is never taken for a text.
    const named = `#${digest}`
    return { value: this.#held.once(digest, Object.freeze(made)), text: named, size }
  }
}
