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

/** Takes a script apart from its start to its end. Each kind of place answers whether it could be read; null: it is none of that kind. */
class Reading {
  readonly #script: string
  readonly #inner: string[] = []
  #plain = ''
  #at = 0
  #quote = ''
  #word = 0
  #bodies: Body[] = []

  constructor(script: string) {
    this.#script = script
  }

  whole(): Nested | undefined {
    while (this.#at < this.#script.length) if (!this.#next()) return undefined
    return this.#quote === '' && this.#bodies.length === 0
      ? { plain: this.#plain, inner: this.#inner }
      : undefined
  }

  #next(): boolean {
    const char = this.#script[this.#at]!
    if (this.#quote === "'") return this.#character(char)
    return (
      this.#escaped(char) ??
      this.#comment(char) ??
      this.#heredoc(char) ??
      this.#opened() ??
      this.#assigned(char) ??
      this.#character(char)
    )
  }

  #escaped(char: string): true | null {
    if (char !== '\\') return null
    this.#plain += this.#script.slice(this.#at, this.#at + 2)
    this.#at += 2
    return true
  }

  #comment(char: string): true | null {
    if (char !== '#' || this.#quote !== '' || !startsWord(this.#plain)) return null
    const end = this.#script.indexOf('\n', this.#at)
    this.#at = end < 0 ? this.#script.length : end
    return true
  }

  #heredoc(char: string): true | null {
    if (char !== '<' || this.#quote !== '' || this.#script[this.#at + 2] === '<') return null
    const found = HEREDOC.exec(this.#script.slice(this.#at))
    if (found === null) return null
    const [all, dash, single, double, bare] = found
    const isQuoted = bare === undefined || all.includes('\\')
    const isShell = SHELL_BEFORE.test(this.#plain.slice(-LONGEST_START))
    const reads = isShell ? 'all' : isQuoted ? 'none' : 'inner'
    this.#bodies.push({ until: single ?? double ?? bare!, isTabbed: dash === '-', reads })
    this.#at += all.length
    return true
  }

  #opened(): boolean | null {
    let opened = substituted(this.#script, this.#at)
    if (opened === null && this.#quote === '') opened = grouped(this.#script, this.#at, this.#plain)
    if (opened === null) return null
    if (opened === undefined) return false
    const { next, plain, inner, drops = false } = opened
    if (drops) {
      const [before, last] = [
        this.#plain.slice(0, -LONGEST_START),
        this.#plain.slice(-LONGEST_START),
      ]
      this.#plain = before + last.replace(/[\w-]+\s*$/u, '')
    }
    if (!this.#isAssigned()) this.#plain += plain
    if (inner !== undefined) this.#inner.push(inner)
    this.#at = next
    return true
  }

  #isAssigned(): boolean {
    return /^[A-Za-z_]\w*\+?=/u.test(this.#plain.slice(this.#word))
  }

  /** What a variable is set to runs nothing: only that it is set is left. */
  #assigned(char: string): true | null {
    if (char !== '$' || !this.#isAssigned()) return null
    this.#at += 1
    return true
  }

  #character(char: string): boolean {
    if (char === this.#quote) this.#quote = ''
    else if (this.#quote === '' && (char === "'" || char === '"')) this.#quote = char
    this.#plain += char
    this.#at += 1
    if (this.#quote !== '') return true
    if (/[\s;&|]/u.test(char)) this.#word = this.#plain.length
    return char !== '\n' || this.#bodiesRead()
  }

  #bodiesRead(): boolean {
    const next = bodyOf(this.#script, this.#at, this.#bodies, this.#inner)
    if (next === undefined) return false
    this.#at = next
    this.#bodies = []
    return true
  }
}

export const nestedIn = (script: string): Nested | undefined => new Reading(script).whole()
