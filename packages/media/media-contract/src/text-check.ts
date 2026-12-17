/** A check of bytes that arrive in order against a declared type, without holding them. */
export type ContentCheck = Readonly<{
  /** False once the bytes taken so far cannot begin a value of the type; it stays false. */
  take(part: Uint8Array): boolean
  /** Whether all the bytes taken make one whole value of the type. */
  end(): boolean
}>

export const TEXT_TYPES: readonly string[] = [
  'text/plain',
  'text/markdown',
  'text/html',
  'text/csv',
  'application/json',
]

function utf8Check(): ContentCheck {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let fine = true
  const decoded = (decode: () => unknown): boolean => {
    try {
      decode()
      return true
    } catch {
      return false
    }
  }
  return {
    take: part => (fine &&= decoded(() => decoder.decode(part, { stream: true }))),
    end: () => fine && decoded(() => decoder.decode()),
  }
}

const VALUE = 0
const ARRAY_FIRST = 1
const OBJECT_FIRST = 2
const KEY = 3
const COLON = 4
const AFTER = 5
const STRING = 6
const ESCAPE = 7
const UNICODE = 8
const LITERAL = 9
const MINUS = 10
const ZERO = 11
const INT = 12
const DOT = 13
const FRAC = 14
const EXP = 15
const EXP_SIGN = 16
const EXP_DIGITS = 17
const FAILED = 18

/** How deep values may nest: the stack of open containers is one bit a level and does not grow past this. */
const MAX_DEPTH = 1 << 20
const BOM = [0xef, 0xbb, 0xbf]
const LITERALS: Readonly<Record<number, readonly number[]>> = {
  0x74: [0x72, 0x75, 0x65],
  0x66: [0x61, 0x6c, 0x73, 0x65],
  0x6e: [0x75, 0x6c, 0x6c],
}
const ESCAPES = new Set([0x22, 0x5c, 0x2f, 0x62, 0x66, 0x6e, 0x72, 0x74])
const isSpace = (b: number) => b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d
const isDigit = (b: number) => b >= 0x30 && b <= 0x39
const isHex = (b: number) => isDigit(b) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66)
const ENDS_A_NUMBER = new Set([ZERO, INT, FRAC, EXP_DIGITS])

/** The syntax of one JSON text, byte by byte; the bytes of strings are checked as UTF-8 elsewhere. */
function jsonSyntax(): ContentCheck {
  const objects = new Uint8Array(MAX_DEPTH / 8)
  let depth = 0
  let state = VALUE
  let key = false
  let left: readonly number[] = []
  let leftAt = 0
  let hex = 0
  let lead: number[] | null = []
  const top = () => (objects[(depth - 1) >> 3]! >> ((depth - 1) & 7)) & 1
  const push = (object: boolean) => {
    if (depth === MAX_DEPTH) return false
    const at = depth >> 3
    const bit = 1 << (depth & 7)
    objects[at] = object ? objects[at]! | bit : objects[at]! & ~bit
    depth += 1
    return true
  }
  const close = (object: number) => {
    if (depth === 0 || top() !== object) return FAILED
    depth -= 1
    return AFTER
  }
  const begin = (b: number): number => {
    if (b === 0x7b) return push(true) ? OBJECT_FIRST : FAILED
    if (b === 0x5b) return push(false) ? ARRAY_FIRST : FAILED
    if (b === 0x22) {
      key = false
      return STRING
    }
    const literal = LITERALS[b]
    if (literal !== undefined) {
      left = literal
      leftAt = 0
      return LITERAL
    }
    if (b === 0x2d) return MINUS
    if (b === 0x30) return ZERO
    return b >= 0x31 && b <= 0x39 ? INT : FAILED
  }
  const step = (b: number): number => {
    switch (state) {
      case VALUE:
        return isSpace(b) ? VALUE : begin(b)
      case ARRAY_FIRST:
        if (isSpace(b)) return ARRAY_FIRST
        return b === 0x5d ? close(0) : begin(b)
      case OBJECT_FIRST:
      case KEY:
        if (isSpace(b)) return state
        if (state === OBJECT_FIRST && b === 0x7d) return close(1)
        key = true
        return b === 0x22 ? STRING : FAILED
      case COLON:
        if (isSpace(b)) return COLON
        return b === 0x3a ? VALUE : FAILED
      case AFTER:
        if (isSpace(b)) return AFTER
        if (b === 0x2c) return depth === 0 ? FAILED : top() === 1 ? KEY : VALUE
        if (b === 0x7d) return close(1)
        return b === 0x5d ? close(0) : FAILED
      case STRING:
        if (b === 0x22) return key ? COLON : AFTER
        if (b === 0x5c) return ESCAPE
        return b < 0x20 ? FAILED : STRING
      case ESCAPE:
        if (b === 0x75) {
          hex = 4
          return UNICODE
        }
        return ESCAPES.has(b) ? STRING : FAILED
      case UNICODE:
        if (!isHex(b)) return FAILED
        hex -= 1
        return hex === 0 ? STRING : UNICODE
      case LITERAL:
        if (b !== left[leftAt]) return FAILED
        leftAt += 1
        return leftAt === left.length ? AFTER : LITERAL
      case MINUS:
        if (b === 0x30) return ZERO
        return b >= 0x31 && b <= 0x39 ? INT : FAILED
      case ZERO:
      case INT:
      case FRAC:
        if (state !== ZERO && isDigit(b)) return state
        if (state !== FRAC && b === 0x2e) return DOT
        if (b === 0x65 || b === 0x45) return EXP
        state = AFTER
        return step(b)
      case DOT:
        return isDigit(b) ? FRAC : FAILED
      case EXP:
        if (b === 0x2b || b === 0x2d) return EXP_SIGN
        return isDigit(b) ? EXP_DIGITS : FAILED
      case EXP_SIGN:
        return isDigit(b) ? EXP_DIGITS : FAILED
      case EXP_DIGITS:
        if (isDigit(b)) return EXP_DIGITS
        state = AFTER
        return step(b)
      default:
        return FAILED
    }
  }
  const feed = (b: number) => {
    if (state !== FAILED) state = step(b)
  }
  /** A byte order mark before the text is dropped, as decoding drops it. */
  const unlead = (final: boolean) => {
    if (lead === null || (!final && lead.length < BOM.length)) return
    const marked = lead.length === BOM.length && lead.every((b, at) => b === BOM[at])
    const held = lead
    lead = null
    if (!marked) for (const b of held) feed(b)
  }
  return {
    take(part) {
      for (const b of part) {
        if (lead !== null) {
          lead.push(b)
          unlead(false)
        } else feed(b)
        if (state === FAILED) return false
      }
      return true
    },
    end() {
      unlead(true)
      return depth === 0 && (state === AFTER || ENDS_A_NUMBER.has(state))
    },
  }
}

/** The check a text type needs as its bytes arrive; null for a type that is not text. */
export function contentCheck(mediaType: string): ContentCheck | null {
  if (!TEXT_TYPES.includes(mediaType)) return null
  const text = utf8Check()
  if (mediaType !== 'application/json') return text
  const syntax = jsonSyntax()
  return {
    take: part => text.take(part) && syntax.take(part),
    end: () => text.end() && syntax.end(),
  }
}
