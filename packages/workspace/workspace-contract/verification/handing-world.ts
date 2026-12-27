import type { LineOfWork } from '../src/copy-values.ts'
import { mayMoveAgain, onHanding, type Handing } from '../src/handing.ts'

/** What a landing brought and is in the source still, as two files. */
type InSource = 'ab' | 'b' | ''
/** `one` did it, and hears of it first. `bee` is whoever else a person may name. */
export type LineName = 'one' | 'bee'
export type Outcome = 'through' | 'hangs together' | 'stops midway' | 'stops unseen'

type Word = Readonly<{ id: string; to: LineName | null; choice: number }>
type Teller = Readonly<{
  word: Word
  line: LineName
  at: 'record' | 'say' | 'settle'
  seen: number
}>

export type World = Readonly<{
  source: InSource
  /** Somebody else wrote where it is. */
  isTouched: boolean
  isOut: boolean
  handing: Handing | null
  isPartly: boolean
  owed: readonly Word[]
  heard: readonly string[]
  hears: Readonly<Record<LineName, boolean>>
  isGone: Readonly<Record<LineName, boolean>>
  teller: Teller | null
  /** Whom a person named last, until that one is through or somebody tries again. */
  chosen: LineName | null
  choices: number
  undoings: number
  stops: number
  broken: string
}>

export const START: World = {
  source: 'ab',
  isTouched: false,
  isOut: false,
  handing: null,
  isPartly: false,
  owed: [],
  heard: [],
  hears: { one: false, bee: false },
  isGone: { one: false, bee: false },
  teller: null,
  chosen: null,
  choices: 0,
  undoings: 0,
  stops: 0,
  broken: '',
}

/** How it once was. Each lets a promise break. */
export type Plan = Readonly<{
  choices: number
  undoings: number
  stops: number
  /** Whatever word is settled says who is at it, though a person named another by then. */
  anyWordSettles?: true
  /** The line hears it before that is on record, and is told of it though another was named. */
  saysFirst?: true
  /** A file that is not as it was counts as taken out, whoever changed it. */
  countsAnyChange?: true
  /** What nobody could see is told as nothing. */
  unseenIsNothing?: true
  /** What was taken out by hand is never tried again. */
  sortedIsTheEnd?: true
}>

const lineOf = (name: LineName) => name as string as LineOfWork
const breaks = (world: World, what: string): World =>
  world.broken === '' ? { ...world, broken: what } : world

export function handingModel(plan: Plan) {
  const without = (world: World, id: string | undefined): readonly Word[] =>
    plan.anyWordSettles === true || plan.saysFirst === true
      ? world.owed
      : world.owed.filter(each => each.id !== id)

  const mayMove = ({ handing, isPartly }: World): boolean =>
    handing === null ||
    (plan.sortedIsTheEnd === true && handing.sorting.kind === 'sorted'
      ? false
      : mayMoveAgain(handing.sorting, isPartly))

  function undo(world: World, outcome: Outcome): World {
    if (world.isOut || world.undoings >= plan.undoings || !mayMove(world)) return world
    const undoings = world.undoings + 1
    const next = { ...world, undoings, chosen: null, owed: without(world, world.handing?.word?.id) }
    const out = (of: World): World =>
      of.source === ''
        ? { ...of, isOut: true, handing: null, isPartly: false }
        : breaks(of, 'it is told that it is out, and it is not')
    const tangled = (source: InSource, isPartly: boolean): World => {
      const word: Word = { id: `u${String(undoings)}`, to: null, choice: world.choices }
      return {
        ...next,
        source,
        isPartly,
        handing: { sorting: { kind: 'nobody' }, word: { id: word.id, isGoing: false } },
        owed: [...next.owed, word],
      }
    }
    if (world.source === '') return out(next)
    if (outcome === 'through') return world.isTouched ? world : out({ ...next, source: '' })
    if (outcome === 'hangs together') return world.isTouched ? tangled(world.source, false) : world
    if (world.source !== 'ab') return world
    if (outcome === 'stops unseen' && plan.unseenIsNothing === true)
      return breaks({ ...next, source: 'b' }, 'it is told that nothing was taken out, and some was')
    return tangled('b', true)
  }

  function give(world: World, line: LineName): World {
    const { handing } = world
    if (handing === null || world.choices >= plan.choices) return world
    const choices = world.choices + 1
    const word: Word = { id: `g${String(choices)}`, to: line, choice: choices }
    const next = onHanding(handing, { act: 'given', line: lineOf(line), word: word.id })
    if (next === null) return world
    const owed = [...without(world, handing.word?.id), word]
    return { ...world, choices, chosen: line, handing: next, owed }
  }

  const settled = (world: World, word: Word, line: LineName | null): World => {
    const owed = world.owed.filter(each => each.id !== word.id)
    const done = { ...world, teller: null, owed }
    if (world.handing === null) return done
    const taken =
      line === null ? ({ kind: 'nobody' } as const) : { kind: 'told' as const, line: lineOf(line) }
    const known = world.handing.word
    const as =
      plan.anyWordSettles === true && known !== null
        ? { ...world.handing, word: { ...known, id: word.id } }
        : world.handing
    const next = onHanding(as, { act: 'settled', taken, word: word.id })
    if (next === null) return done
    const chosen = line === null && word.to === world.chosen ? null : world.chosen
    return { ...done, handing: next, chosen }
  }

  /** One tells whoever is to hear of it, the oldest word first. After a stop it begins again, and says nothing twice. */
  function tell(world: World): World {
    const { teller } = world
    if (teller === null) {
      const [word] = world.owed
      if (word === undefined) return world
      const line = word.to ?? 'one'
      if (world.isGone[line]) return settled(world, word, null)
      const at = plan.saysFirst === true ? 'say' : 'record'
      return { ...world, teller: { word, line, at, seen: world.choices } }
    }
    const { word, line, at } = teller
    if (at === 'record') {
      const next =
        world.handing === null
          ? null
          : onHanding(world.handing, { act: 'going', line: lineOf(line), word: word.id })
      if (next === null)
        return { ...world, teller: null, owed: world.owed.filter(each => each.id !== word.id) }
      return { ...world, handing: next, teller: { ...teller, at: 'say', seen: world.choices } }
    }
    if (at === 'say') {
      const said = { ...world, teller: { ...teller, at: 'settle' as const } }
      if (world.heard.includes(word.id)) return said
      const now = {
        ...said,
        heard: [...world.heard, word.id],
        hears: { ...world.hears, [line]: true },
      }
      return teller.seen > word.choice
        ? breaks(now, 'one is woken for it after another was named')
        : now
    }
    return settled(world, word, line)
  }

  /** Whoever heard of it takes it out, or does not. Its round ends either way. */
  function endRound(world: World, line: LineName, takesItOut: boolean): World {
    if (!world.hears[line] || world.isGone[line]) return world
    const source = takesItOut ? '' : world.source
    const next = { ...world, source, hears: { ...world.hears, [line]: false } }
    if (world.handing === null) return next
    const isLeft = plan.countsAnyChange === true && world.isTouched ? false : source !== ''
    const by = {
      act: 'round-ended',
      line: lineOf(line),
      by: null,
      said: 'no',
      atMs: 1,
    } as const
    const handing = onHanding(world.handing, { ...by, isLeft })
    if (handing === null) return next
    const noted = { ...next, handing, chosen: world.chosen === line ? null : world.chosen }
    return handing.sorting.kind === 'sorted' && source !== ''
      ? breaks(noted, 'it is told that it was taken out by hand, and it is there')
      : noted
  }

  const touch = (world: World): World =>
    world.isTouched || world.source === '' ? world : { ...world, isTouched: true }
  const leave = (world: World, line: LineName): World =>
    world.isGone[line] ? world : { ...world, isGone: { ...world.isGone, [line]: true } }
  const stop = (world: World): World =>
    world.teller === null || world.stops >= plan.stops
      ? world
      : { ...world, teller: null, stops: world.stops + 1 }

  function broken(world: World): string {
    if (world.broken !== '') return world.broken
    const { handing, chosen, owed } = world
    if (handing === null) return ''
    const { sorting, word } = handing
    if (chosen !== null && !(sorting.kind !== 'nobody' && sorting.line === lineOf(chosen)))
      return 'whom a person named is not on record any more'
    if (word !== null && !owed.some(({ id }) => id === word.id))
      return 'it waits for a word that nobody says'
    const mayBeGiven = (['one', 'bee'] as const).some(
      line => onHanding(handing, { act: 'given', line: lineOf(line), word: 'x' }) !== null,
    )
    return mayMove(world) || mayBeGiven ? '' : 'nobody can go on with it'
  }

  return { undo, give, tell, endRound, touch, leave, stop, broken }
}

/** The ways that were found broken, each as it was. */
export const BROKEN_HANDING = {
  anyWordSettles: { choices: 1, undoings: 1, stops: 0, anyWordSettles: true },
  saysFirst: { choices: 1, undoings: 1, stops: 0, saysFirst: true },
  countsAnyChange: { choices: 0, undoings: 1, stops: 0, countsAnyChange: true },
  unseenIsNothing: { choices: 0, undoings: 1, stops: 0, unseenIsNothing: true },
  sortedIsTheEnd: { choices: 0, undoings: 1, stops: 0, sortedIsTheEnd: true },
} as const satisfies Readonly<Record<string, Plan>>
