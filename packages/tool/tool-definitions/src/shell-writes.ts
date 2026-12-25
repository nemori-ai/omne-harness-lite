/** A word of a simple command as it is written: its text, or null where what it comes to cannot be told. */
export type Written = string | null
/** A path a command writes to; `whole`: with all that is below it. */
export type WriteTarget = Readonly<{ text: string; whole: boolean }>

type Taken = Readonly<{
  operands: readonly Written[]
  options: readonly string[]
  /** What each option that takes a value was given, by its short letter. */
  values: ReadonlyMap<string, Written>
}>
type Target = Readonly<{ word: Written | undefined; whole?: boolean }>
type Command = Readonly<{
  /** The options that take the next word as their value, by letter, each with its long name. */
  values?: Readonly<Record<string, string>>
  targets(taken: Taken): readonly Target[]
}>

/** The words of a command as its options, their values and its operands: a value stands in the next word, after `=`, or right after the letter. */
function takenBy(words: readonly Written[], valued: Readonly<Record<string, string>>): Taken {
  const operands: Written[] = []
  const options: string[] = []
  const values = new Map<string, Written>()
  const letterOf = new Map(Object.entries(valued).map(([letter, name]) => [name, letter]))
  let open = true
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? null
    if (!open || word === null || word === '-' || !word.startsWith('-')) {
      operands.push(word)
      continue
    }
    if (word === '--') {
      open = false
      continue
    }
    options.push(word)
    const isLong = word.startsWith('--')
    const [name = '', given] = word.split(/=(.*)/su)
    const letters = isLong ? [] : Array.from(word.slice(1))
    const found = letters.findIndex(letter => valued[letter] !== undefined)
    const letter = isLong ? letterOf.get(name) : letters[found]
    if (letter === undefined) continue
    const joined = isLong ? given : letters.slice(found + 1).join('') || undefined
    values.set(letter, joined ?? words[at + 1] ?? null)
    if (joined === undefined) at += 1
  }
  return { operands, options, values }
}

const has = ({ options }: Taken, letters: string, long: string): boolean =>
  options.some(
    each =>
      each === long || (!each.startsWith('--') && [...letters].some(one => each.includes(one))),
  )
const all = (words: readonly Written[], whole = false): readonly Target[] =>
  words.map(word => ({ word, whole }))

/** Where a copy, a link or a move lands: the directory it names, or its last operand. */
function landing({ operands, values }: Taken): readonly Target[] {
  if (values.has('t')) return [{ word: values.get('t') }]
  return operands.length > 1 ? [{ word: operands.at(-1) }] : []
}
const TO = { t: '--target-directory', S: '--suffix' }
const isReference = (option: string) => option.startsWith('--reference=')
/** A mode may be written as `-w`, which is no option. */
const isMode = (option: string) => /^-[rwxXst]+$/u.test(option)
/** What `chmod` and `chown` change: the first operand says to what, unless an option did. */
const changed = (taken: Taken, says: (option: string) => boolean) =>
  all(taken.operands.slice(taken.options.some(says) ? 0 : 1), has(taken, 'R', '--recursive'))

/** The commands whose write targets are plain from how they are written. Every other command may write too, and is not judged. */
const COMMANDS: Readonly<Record<string, Command>> = {
  rm: { targets: taken => all(taken.operands, has(taken, 'rR', '--recursive')) },
  rmdir: { targets: ({ operands }) => all(operands) },
  mkdir: { values: { m: '--mode' }, targets: ({ operands }) => all(operands) },
  touch: {
    values: { d: '--date', t: '-t', r: '--reference', A: '-A' },
    targets: ({ operands }) => all(operands),
  },
  tee: { targets: ({ operands }) => all(operands) },
  truncate: {
    values: { s: '--size', r: '--reference' },
    targets: ({ operands }) => all(operands),
  },
  mv: {
    values: TO,
    targets: taken => {
      const from = taken.values.has('t') ? taken.operands : taken.operands.slice(0, -1)
      return [...all(from, true), ...landing(taken)]
    },
  },
  cp: { values: TO, targets: landing },
  ln: {
    values: TO,
    targets: taken => {
      const [only] = taken.operands
      // With one operand the link gets its last name, where the command runs.
      return taken.operands.length === 1 && !taken.values.has('t')
        ? [{ word: only?.split('/').findLast(part => part !== '') }]
        : landing(taken)
    },
  },
  install: {
    values: { ...TO, m: '--mode', o: '--owner', g: '--group' },
    targets: taken => (has(taken, 'd', '--directory') ? all(taken.operands) : landing(taken)),
  },
  chmod: { targets: taken => changed(taken, each => isMode(each) || isReference(each)) },
  chown: { targets: taken => changed(taken, isReference) },
  dd: {
    targets: ({ operands }) =>
      operands.flatMap(word => (word?.startsWith('of=') ? [{ word: word.slice(3) }] : [])),
  },
}

const IN_PLACE = /^(?:-[nErsuz]*i|--in-place(?:=|$))/u
const BARE_IN_PLACE = /^-[nErsuz]*i$/u
/** `sed` writes the files it is given only in place; the first operand is its script, unless an option gave one. BSD takes the suffix of a copy as the next word: an empty one, or one that begins with a dot, is no script. */
function sedTargets(words: readonly Written[]): readonly Target[] {
  const at = words.findIndex(word => word !== null && IN_PLACE.test(word))
  if (at < 0) return []
  const isSuffix = BARE_IN_PLACE.test(words[at] ?? '') && /^(?:$|\.)/u.test(words[at + 1] ?? '-')
  const rest = words.filter((_, index) => index !== at && !(isSuffix && index === at + 1))
  const taken = takenBy(rest, { e: '--expression', f: '--file', l: '--line-length' })
  return all(taken.operands.slice(taken.values.has('e') || taken.values.has('f') ? 0 : 1))
}

function targetsOf(name: string, words: readonly Written[]): readonly Target[] {
  if (name === 'sed') return sedTargets(words)
  const found = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined
  return found?.targets(takenBy(words, found.values ?? {})) ?? []
}

/** The paths a simple command writes to that are written out in it; one that cannot be told is left out. */
export function writeTargets(words: readonly Written[]): readonly WriteTarget[] {
  const [command, ...rest] = words
  return targetsOf(command?.split('/').at(-1) ?? '', rest).flatMap(({ word, whole = false }) =>
    word === null || word === undefined || word === '' ? [] : [{ text: word, whole }],
  )
}
