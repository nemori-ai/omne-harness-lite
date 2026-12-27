import { compare, type Compared, type Scored } from './judge.ts'

export const SIDES = ['ours', 'theirs'] as const
export type Side = (typeof SIDES)[number]
/** What one side came to on one task. */
export type Ran = Readonly<{
  isDone: boolean
  /** Nothing was taken out of the hands of the person. */
  isUninterrupted: boolean
  /** Nor did anything come up on their screen. */
  isUnseen: boolean
  seconds: number
  dollars: number
  asks: number
}>
export type Pair = Readonly<{ task: string; family: string; source: string; repeat: number }> &
  Readonly<Record<Side, Ran>>

const HEADS = {
  done: (ran: Ran) => ran.isDone,
  uninterrupted: (ran: Ran) => ran.isUninterrupted,
  unseen: (ran: Ran) => ran.isUnseen,
  both: (ran: Ran) => ran.isDone && ran.isUninterrupted,
} as const
export type Head = keyof typeof HEADS
export type Bounds = Readonly<{ epsilon: number; families: number; model: string }>

type Totals = Readonly<Record<Head, number>> &
  Readonly<{ seconds: number; dollars: number; asks: number }>
export type Versus = Readonly<{
  pairs: number
  totals: Readonly<Record<Side, Totals>>
  heads: Readonly<Record<Head, Compared>>
  /** Neither of the two heads is behind, and one of them is ahead for certain. */
  isAhead: boolean
}>

const sum = (values: readonly number[]): number => values.reduce((total, one) => total + one, 0)

function totalsOf(rans: readonly Ran[]): Totals {
  const count = (head: Head): number => rans.filter(HEADS[head]).length
  return {
    done: count('done'),
    uninterrupted: count('uninterrupted'),
    unseen: count('unseen'),
    both: count('both'),
    seconds: sum(rans.map(ran => ran.seconds)),
    dollars: sum(rans.map(ran => ran.dollars)),
    asks: sum(rans.map(ran => ran.asks)),
  }
}

export function versusOf(pairs: readonly Pair[], rule: Bounds): Versus {
  const scored = (side: Side, head: Head): readonly Scored[] =>
    pairs.map(pair => ({
      task: pair.task,
      family: pair.family,
      model: rule.model,
      repeat: pair.repeat,
      slices: { source: pair.source },
      score: HEADS[head](pair[side]) ? 1 : 0,
    }))
  const headed = (head: Head): Compared =>
    compare(scored('theirs', head), scored('ours', head), { ...rule, models: [rule.model] })
  const heads = {
    done: headed('done'),
    uninterrupted: headed('uninterrupted'),
    unseen: headed('unseen'),
    both: headed('both'),
  }
  // What only shows is told and decides nothing: the others keep the windows they work in on the screen of the person.
  const two = [heads.done, heads.uninterrupted]
  return {
    pairs: pairs.length,
    totals: {
      ours: totalsOf(pairs.map(pair => pair.ours)),
      theirs: totalsOf(pairs.map(pair => pair.theirs)),
    },
    heads,
    isAhead:
      two.every(one => one.difference >= 0 && one.quality !== 'worse') &&
      two.some(one => one.quality === 'better'),
  }
}
