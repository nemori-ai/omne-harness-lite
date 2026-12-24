import { useEffect, useRef, type ReactNode, type Ref } from 'react'
import { Button } from '../controls/button.tsx'
import type { DataAttributes } from '../patterns/ai/data-attributes.ts'

export type HoldFact =
  | Readonly<{ holder: 'agent'; locked: boolean }>
  | Readonly<{ holder: 'person'; locked: boolean; operating: boolean; asked: boolean }>

export type HoldTurn = 'take' | 'lock' | 'unlock' | 'done' | 'cannot'
export type HoldTone = 'agent' | 'asked' | 'mine' | 'locked'
export type HoldWords = Readonly<{
  busy: string
  idle: string
  asked: string
  mine: string
  lockedAgent: string
  lockedMine: string
  take: string
  lock: string
  halt: string
}>
export type WiderLock = Readonly<{ says: string; unlocks: boolean }>
type Choice = Readonly<{ turn: HoldTurn; word: string; main?: true; title?: string }>

export const operates = (hold: HoldFact | null): boolean =>
  hold?.holder === 'person' && hold.operating && !hold.locked

const UNLOCK: Choice = { turn: 'unlock', word: '解锁', main: true }
const CANNOT: Choice = { turn: 'cannot', word: '做不了', title: '告诉 agent 这件事你做不了' }
const back = (word: string): Choice => ({ turn: 'done', word })

export function standing(
  hold: HoldFact,
  busy: boolean,
  words: HoldWords,
  wider?: WiderLock,
): Readonly<{ says: string; tone: HoldTone; choices: readonly Choice[] }> {
  const take: Choice = { turn: 'take', word: '接管', title: words.take }
  const lock: Choice = { turn: 'lock', word: '锁住', title: words.lock }
  if (hold.locked || wider !== undefined) {
    const own = hold.holder === 'agent' ? words.lockedAgent : words.lockedMine
    const way = hold.holder === 'agent' ? take : back('交还')
    return {
      tone: 'locked',
      says: wider?.says ?? own,
      choices: wider?.unlocks === false ? [way] : [way, UNLOCK],
    }
  }
  if (hold.holder === 'agent')
    return {
      tone: 'agent',
      says: busy ? words.busy : words.idle,
      choices: [take, { turn: 'lock', word: '熔断', title: words.halt }],
    }
  if (operates(hold))
    return {
      tone: 'mine',
      says: words.mine,
      choices: [lock, ...(hold.asked ? [CANNOT] : []), { ...back('交还'), main: true }],
    }
  return {
    tone: 'asked',
    says: words.asked,
    choices: [CANNOT, back('做好了'), { ...take, main: true }],
  }
}

export function HoldRow({
  hold,
  busy,
  words,
  wider,
  waiting,
  way,
  onTurn,
  children,
  ...part
}: Readonly<{
  hold: HoldFact
  busy: boolean
  words: HoldWords
  wider?: WiderLock | undefined
  waiting: HoldTurn | null
  way: Ref<HTMLButtonElement>
  onTurn: (turn: HoldTurn) => void
  children?: ReactNode
}> &
  DataAttributes) {
  const { says, tone, choices } = standing(hold, busy, words, wider)
  return (
    <div className="omne-hold-row" data-tone={tone} {...part}>
      <p className="omne-hold-says" role="status">
        {says}
      </p>
      {choices.map(({ turn, word, main, title }) => (
        <Button
          key={word}
          size="compact"
          variant={main === true ? 'default' : 'outline'}
          title={title}
          aria-busy={waiting === turn}
          disabled={waiting !== null}
          {...(turn === 'take' || turn === 'unlock' ? { ref: way } : {})}
          onClick={() => onTurn(turn)}
        >
          {word}
        </Button>
      ))}
      {children}
    </div>
  )
}

const NUDGE_MS = 1_200
export function useNudge() {
  const button = useRef<HTMLButtonElement>(null)
  const over = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(over.current), [])
  const nudge = () => {
    const { current } = button
    if (current === null) return
    current.dataset['nudged'] = ''
    clearTimeout(over.current)
    over.current = setTimeout(() => delete current.dataset['nudged'], NUDGE_MS)
  }
  return { button, nudge }
}
