/** What a thing told to those who watch weighs. `now`: only the latest of its name says anything, and one that lasts is
 * told to whoever comes later; a `word` is told to each, and to those who come later while it is open. */
export type Weight =
  | Readonly<{ as: 'picture'; number: number; alone: boolean }>
  | Readonly<{ as: 'now'; name: string; lasts: boolean }>
  | Readonly<{ as: 'word'; opens?: string; settles?: string }>
export type Weigh<S> = (sight: S) => Weight

type Line<S> = Readonly<{ told: readonly S[]; lost: boolean; pixels: number }>
export type Audience<S> = Readonly<{
  lines: ReadonlyMap<number, Line<S>>
  lasting: ReadonlyMap<string, S>
  taken: number
}>
/** `look`: a picture that stands on its own is wanted now, so many pixels wide. */
export type Look = Readonly<{ look: number | null }>

export const NOBODY: Audience<never> = {
  lines: new Map<number, never>(),
  lasting: new Map<string, never>(),
  taken: 0,
}
export const PICTURES_AHEAD = 3

const widest = (lines: Audience<unknown>['lines']): number =>
  Math.max(...[...lines.values()].map(({ pixels }) => pixels))

/** Whoever takes too long loses the pictures in between, and goes on from one that stands on its own. */
function queued<S>(line: Line<S>, sight: S, weigh: Weigh<S>): Line<S> {
  const weight = weigh(sight)
  if (weight.as === 'picture') {
    if (line.lost && !weight.alone) return line
    const others = line.told.filter(one => weigh(one).as !== 'picture')
    if (line.told.length - others.length >= PICTURES_AHEAD)
      return { ...line, told: others, lost: true }
    return { ...line, told: [...line.told, sight], lost: false }
  }
  if (weight.as === 'word') return { ...line, told: [...line.told, sight] }
  const older = (one: S) => {
    const its = weigh(one)
    return its.as === 'now' && its.name === weight.name
  }
  return { ...line, told: [...line.told.filter(one => !older(one)), sight] }
}

export function comes<S>(
  audience: Audience<S>,
  who: number,
  pixels: number,
): Readonly<{ audience: Audience<S> }> & Look {
  const line: Line<S> = { told: [...audience.lasting.values()], lost: true, pixels }
  const lines = new Map(audience.lines).set(who, line)
  return { audience: { ...audience, lines }, look: widest(lines) }
}

/** `rest`: they were the last one, and no picture is wanted any more. */
export function leaves<S>(
  audience: Audience<S>,
  who: number,
): Readonly<{ audience: Audience<S>; rest: boolean }> {
  if (!audience.lines.has(who)) return { audience, rest: false }
  const lines = new Map(audience.lines)
  lines.delete(who)
  return { audience: { ...audience, lines }, rest: lines.size === 0 }
}

export function tells<S>(
  audience: Audience<S>,
  sight: S,
  weigh: Weigh<S>,
): Readonly<{ audience: Audience<S> }> & Look {
  const weight = weigh(sight)
  const lasting = new Map(audience.lasting)
  if (weight.as === 'now' && weight.lasts) lasting.set(weight.name, sight)
  if (weight.as === 'word' && weight.opens !== undefined) lasting.set(weight.opens, sight)
  if (weight.as === 'word' && weight.settles !== undefined) lasting.delete(weight.settles)
  let fell = false
  const lines = new Map<number, Line<S>>()
  for (const [who, line] of audience.lines) {
    const next = queued(line, sight, weigh)
    fell ||= next.lost && !line.lost
    lines.set(who, next)
  }
  return { audience: { ...audience, lines, lasting }, look: fell ? widest(lines) : null }
}

/** The next thing for one of them. `seen`: the picture whoever is furthest ahead has now; those behind them skip. */
export function takes<S>(
  audience: Audience<S>,
  who: number,
  weigh: Weigh<S>,
): Readonly<{ audience: Audience<S>; sight: S | undefined; seen: number | null }> {
  const line = audience.lines.get(who)
  const [sight, ...told] = line?.told ?? []
  if (line === undefined || sight === undefined) return { audience, sight: undefined, seen: null }
  const weight = weigh(sight)
  const ahead = weight.as === 'picture' && weight.number > audience.taken
  const taken = ahead ? weight.number : audience.taken
  const lines = new Map(audience.lines).set(who, { ...line, told })
  return { audience: { ...audience, lines, taken }, sight, seen: ahead ? taken : null }
}
