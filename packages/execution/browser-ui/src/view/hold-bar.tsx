import type { BrowserHoldView } from '@omne-harness/browser-protocol'
import { Button } from '@omne-harness/ui-kit'
import type { Ref } from 'react'
import { operates } from '../model/tab-sight.ts'
import { browserHoldBar } from '../parts.ts'

export type Turn = 'take' | 'lock' | 'unlock' | 'done' | 'cannot'
type Choice = Readonly<{ turn: Turn; word: string; main?: true; title?: string }>

const LOCK_SAYS = '锁住之后谁都动不了这一页，也不会自动交回，只有你能解开'
const TAKE: Choice = { turn: 'take', word: '接管', title: 'agent 立刻停手，这一页归你操作' }
const LOCK: Choice = { turn: 'lock', word: '锁住', title: LOCK_SAYS }
const UNLOCK: Choice = { turn: 'unlock', word: '解锁', main: true }
const HALT: Choice = { turn: 'lock', word: '熔断', title: `马上停住 agent。${LOCK_SAYS}` }
const CANNOT: Choice = { turn: 'cannot', word: '做不了', title: '告诉 agent 这件事你做不了' }
const back = (word: string): Choice => ({ turn: 'done', word })

/** What the person may do with the tab as it is held now, and how it is said to them. */
export function standing(
  hold: BrowserHoldView,
  busy: boolean,
): Readonly<{ says: string; tone: 'agent' | 'asked' | 'mine' | 'locked'; choices: Choice[] }> {
  if (hold.locked)
    return hold.holder === 'agent'
      ? { tone: 'locked', says: '锁着，agent 碰不了这一页', choices: [TAKE, UNLOCK] }
      : {
          tone: 'locked',
          says: '锁着，谁都动不了，也不会自动交回',
          choices: [back('交还'), UNLOCK],
        }
  if (hold.holder === 'agent')
    return {
      tone: 'agent',
      says: busy ? 'agent 正在操作，你在旁观' : '你在旁观，agent 随时可以用这一页',
      choices: [TAKE, HALT],
    }
  const asked = hold.why === 'card'
  if (operates(hold))
    return {
      tone: 'mine',
      says: '你已接管，agent 停手了',
      choices: [LOCK, ...(asked ? [CANNOT] : []), { ...back('交还'), main: true }],
    }
  return {
    tone: 'asked',
    says: 'agent 请你帮忙，按「接管」就能动手',
    choices: [CANNOT, back('做好了'), { ...TAKE, main: true }],
  }
}

export function HoldBar({
  hold,
  busy,
  waiting,
  take,
  onTurn,
}: Readonly<{
  hold: BrowserHoldView
  busy: boolean
  waiting: Turn | null
  /** The button that lets the person in, to be pointed out when they touch the page without it. */
  take: Ref<HTMLButtonElement>
  onTurn: (turn: Turn) => void
}>) {
  const { says, tone, choices } = standing(hold, busy)
  return (
    <div className="browser-hold" data-tone={tone} {...browserHoldBar.props}>
      <p className="browser-hold-says" role="status">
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
          {...(turn === 'take' || turn === 'unlock' ? { ref: take } : {})}
          onClick={() => onTurn(turn)}
        >
          {word}
        </Button>
      ))}
    </div>
  )
}
