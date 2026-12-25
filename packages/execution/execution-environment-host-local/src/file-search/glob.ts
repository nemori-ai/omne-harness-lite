import { RE2JS } from 're2js'

export type Glob = (subject: string) => boolean

const NAMED_CLASSES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    ['alnum', 'alpha', 'blank', 'cntrl', 'digit', 'lower', 'space', 'upper', 'xdigit'].map(name => [
      name,
      `[:${name}:]`,
    ]),
  ),
  graph: '!-.0-~',
  print: ' -.0-~',
  punct: '!-.:-@\\[-`{-~',
}

const inClass = (char: string) => (/[\\\]^[-]/u.test(char) ? `\\${char}` : char)

/** A range without the slash, which a class of a glob never matches. */
function range(low: string, high: string): string {
  if (low > high) return ''
  if (low > '/' || high < '/')
    return low === high ? inClass(low) : `${inClass(low)}-${inClass(high)}`
  return range(low, '.') + range('0', high)
}

type Read = Readonly<{ regex: string; next: number }>

function readChar(
  chars: readonly string[],
  at: number,
): Readonly<{ char: string; next: number }> | undefined {
  const [char, next] = chars[at] === '\\' ? [chars[at + 1], at + 2] : [chars[at], at + 1]
  return char === undefined ? undefined : { char, next }
}

function readNamed(chars: readonly string[], at: number): Read | undefined {
  const end = chars.indexOf(':', at + 2)
  const regex = NAMED_CLASSES[chars.slice(at + 2, end).join('')]
  return end > 0 && chars[end + 1] === ']' && regex !== undefined
    ? { regex, next: end + 2 }
    : undefined
}

function readRange(chars: readonly string[], at: number): Read | undefined {
  const low = readChar(chars, at)
  if (low === undefined) return undefined
  const ends = chars[low.next + 1]
  if (chars[low.next] !== '-' || ends === undefined || ends === ']')
    return { regex: range(low.char, low.char), next: low.next }
  const high = readChar(chars, low.next + 1)
  return high && { regex: range(low.char, high.char), next: high.next }
}

function readClass(chars: readonly string[], start: number): Read | undefined {
  const negated = chars[start] === '!' || chars[start] === '^'
  const first = negated ? start + 1 : start
  let [body, at] = ['', first]
  while (at === first || chars[at] !== ']') {
    const named = chars[at] === '[' && chars[at + 1] === ':'
    const read = named ? readNamed(chars, at) : readRange(chars, at)
    if (read === undefined) return undefined
    body += read.regex
    at = read.next
  }
  const regex = negated ? `[^/${body}]` : body === '' ? '[^\\x00-\\x{10FFFF}]' : `[${body}]`
  return { regex, next: at + 1 }
}

function readStars(chars: readonly string[], start: number, inBraces: boolean): Read {
  let next = start
  while (chars[next] === '*') next++
  const opens = start === 0 || (inBraces ? '/{,' : '/').includes(chars[start - 1]!)
  const closes = next === chars.length || (inBraces && ',}'.includes(chars[next]!))
  if (next - start < 2 || !opens) return { regex: '[^/]*', next }
  if (chars[next] === '/') return { regex: '(?:.*/)?', next: next + 1 }
  return { regex: closes ? '.*' : '[^/]*', next }
}

/** Undefined when a class, a brace or an escape is not closed. */
function translate(glob: string, braces: boolean): string | undefined {
  const chars = [...glob]
  let [regex, at, depth] = ['', 0, 0]
  const read = (): Read | undefined => {
    const char = chars[at]!
    if (char === '*') return readStars(chars, at, depth > 0)
    if (char === '?') return { regex: '[^/]', next: at + 1 }
    if (char === '[') return readClass(chars, at + 1)
    if (braces && char === '{') {
      depth++
      return { regex: '(?:', next: at + 1 }
    }
    if (depth > 0 && char === ',') return { regex: '|', next: at + 1 }
    if (depth > 0 && char === '}') {
      depth--
      return { regex: ')', next: at + 1 }
    }
    const literal = readChar(chars, at)
    return literal && { regex: RE2JS.quote(literal.char), next: literal.next }
  }
  while (at < chars.length) {
    const piece = read()
    if (piece === undefined) return undefined
    regex += piece.regex
    at = piece.next
  }
  return depth === 0 ? regex : undefined
}

const plain = (text: string) => !/[*?[\\{]/u.test(text)

/** `*`, `?` and a class stay within one name, `**` between slashes goes over any number of them. RE2 keeps it linear. */
export function compileGlob(
  glob: string,
  options: Readonly<{ braces: boolean; ignoreCase: boolean }>,
): Glob | undefined {
  if (!options.ignoreCase) {
    if (plain(glob)) return subject => subject === glob
    const ending = glob.slice(1)
    if (glob.startsWith('*') && plain(ending) && !ending.includes('/'))
      return subject => subject.endsWith(ending) && !subject.includes('/')
  }
  const regex = translate(glob, options.braces)
  if (regex === undefined) return undefined
  const flags = RE2JS.DOTALL | (options.ignoreCase ? RE2JS.CASE_INSENSITIVE : 0)
  const compiled = RE2JS.compile(regex, flags)
  return subject => compiled.matches(subject)
}
