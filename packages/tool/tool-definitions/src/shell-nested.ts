/** A script taken apart: what stands in it by itself, and what stands inside another command and runs as a script of its own. */
export type Nested = Readonly<{ plain: string; inner: readonly string[] }>

const WORKED_OUT = '$_'
const LONGEST_START = 200
const SHELL_BEFORE = /(?:^|[\s;|&(/])(?:ba|z|da|k)?sh(?:\s+-\S+)*\s*$/u
const startsWord = (before: string) => /^[\s;&|]?$/u.test(before.slice(-1))
const HEREDOC = /^<<(-?)\s*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([\w.-]+))/u

/** Where the text that opened just before `from` closes. Undefined: it does not. */
function closing(script: string, from: number, close: string): number | undefined {
  let quote = ''
  let deep = 0
  for (let at = from; at < script.length; at += 1) {
    const char = script[at]!
    if (char === '\\' && quote !== "'") at += 1
    else if (quote !== '') quote = char === quote ? '' : quote
    else if (char === close && deep === 0) return at
    else if (char === "'" || char === '"') quote = char
    else if (char === '(') deep += 1
    else if (char === ')') deep -= 1
  }
  return undefined
}

/** `drops`: the word before it goes too, as the name of a function does. */
type Taken = Readonly<{ next: number; plain: string; inner?: string; drops?: true }>

function taken(script: string, at: number, open: string, close: string, plain: string) {
  const from = at + open.length
  const end = closing(script, from, close)
  return end === undefined
    ? undefined
    : { next: end + close.length, plain, inner: script.slice(from, end) }
}

/** What runs inside of this place, in double quotes too. Null: nothing opens here. */
function substituted(script: string, at: number): Taken | null | undefined {
  if (script.startsWith('$((', at)) {
    const end = script.indexOf('))', at)
    return end < 0 ? undefined : { next: end + 2, plain: WORKED_OUT }
  }
  if (script.startsWith('$(', at)) return taken(script, at, '$(', ')', WORKED_OUT)
  return script[at] === '`' ? taken(script, at, '`', '`', WORKED_OUT) : null
}

function grouped(script: string, at: number, before: string): Taken | null | undefined {
  const char = script[at]!
  if (/[<>]/u.test(char) && script[at + 1] === '(')
    return taken(script, at, `${char}(`, ')', WORKED_OUT)
  if (char === '(')
    return script[at + 1] === ')'
      ? { next: at + 2, plain: ' ', drops: true }
      : taken(script, at, '(', ')', startsWord(before) ? ':' : WORKED_OUT)
  const isAlone = startsWord(before) && /^.(?:[\s;&|]|$)/u.test(script.slice(at, at + 2))
  return isAlone && (char === '{' || char === '}')
    ? { next: at + 1, plain: char === '{' ? ' ' : ':' }
    : null
}

type Body = Readonly<{ until: string; isTabbed: boolean; reads: 'all' | 'inner' | 'none' }>

function bodyOf(script: string, at: number, bodies: readonly Body[], inner: string[]) {
  let next: number | undefined = at
  for (const { until, isTabbed, reads } of bodies) {
    const lines = script.slice(next).split('\n')
    const end = lines.findIndex(line => (isTabbed ? line.replace(/^\t+/u, '') : line) === until)
    if (end < 0) return undefined
    const text = lines.slice(0, end).join('\n')
    if (reads === 'all') inner.push(text)
    // In a body only what is worked out runs; a quote in it is a plain character.
    if (reads === 'inner') inner.push(...(nestedIn(text.replaceAll(/["']/gu, ' '))?.inner ?? []))
    next = Math.min(next + lines.slice(0, end + 1).join('\n').length + 1, script.length)
  }
  return next
}

export function nestedIn(script: string): Nested | undefined {
  const inner: string[] = []
  let plain = ''
  let quote = ''
  let word = 0
  let bodies: Body[] = []
  const isAssigned = () => /^[A-Za-z_]\w*\+?=/u.test(plain.slice(word))
  for (let at = 0; at < script.length;) {
    const char = script[at]!
    if (char === '\\' && quote !== "'") {
      plain += script.slice(at, at + 2)
      at += 2
      continue
    }
    if (char === '#' && quote === '' && startsWord(plain)) {
      at = script.indexOf('\n', at) < 0 ? script.length : script.indexOf('\n', at)
      continue
    }
    const heredoc =
      quote === '' && char === '<' && script[at + 2] !== '<' ? HEREDOC.exec(script.slice(at)) : null
    if (heredoc !== null) {
      const [all, dash, single, double, bare] = heredoc
      const isQuoted = bare === undefined || all.includes('\\')
      const reads = SHELL_BEFORE.test(plain.slice(-LONGEST_START))
        ? 'all'
        : isQuoted
          ? 'none'
          : 'inner'
      bodies.push({ until: single ?? double ?? bare!, isTabbed: dash === '-', reads })
      at += all.length
      continue
    }
    let opened = quote === "'" ? null : substituted(script, at)
    if (opened === null && quote === '') opened = grouped(script, at, plain)
    if (opened === undefined) return undefined
    if (opened !== null) {
      if (opened.drops === true)
        plain =
          plain.slice(0, -LONGEST_START) + plain.slice(-LONGEST_START).replace(/[\w-]+\s*$/u, '')
      if (!isAssigned()) plain += opened.plain
      if (opened.inner !== undefined) inner.push(opened.inner)
      at = opened.next
      continue
    }
    // What a variable is set to runs nothing: only that it is set is left.
    if (char === '$' && quote !== "'" && isAssigned()) {
      at += 1
      continue
    }
    if (char === quote) quote = ''
    else if (quote === '' && (char === "'" || char === '"')) quote = char
    plain += char
    at += 1
    if (quote === '' && /[\s;&|]/u.test(char)) word = plain.length
    if (char === '\n' && quote === '' && bodies.length > 0) {
      const next = bodyOf(script, at, bodies, inner)
      if (next === undefined) return undefined
      at = next
      bodies = []
    }
  }
  return quote === '' && bodies.length === 0 ? { plain, inner } : undefined
}
