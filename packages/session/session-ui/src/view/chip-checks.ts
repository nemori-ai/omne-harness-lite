import { useCallback, useContext, useRef, type RefObject } from 'react'
import { pointedOfThing } from '../model/mention-list.ts'
import { pointedPassage, readPassage, saidBy } from '../model/said-passages.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import type { Open } from '../model/session-machine.ts'
import type { Pointed, Told } from '../model/words.ts'
import { PointingContext } from './mention-picker.tsx'
import type { WordsEditor } from './words-editor.ts'

export type CheckChips = (pointed: readonly Pointed[], isKnown?: boolean) => void

const DOUBT = { doubt: '没核过它是不是写的这一样' }
const GONE = { doubt: '不在了，或这个会话碰不到' }
const LONG_MS = 300

/** What came in from elsewhere says of itself what it is: its source is asked, and what it says is shown. */
export function useChipChecks(
  field: RefObject<WordsEditor | null>,
  driver: SessionDriver,
  { session, content: { entries } }: Open,
): CheckChips {
  const passages = useContext(PointingContext)?.passages
  const latest = useRef({ session, entries })
  latest.current = { session, entries }
  return useCallback(
    (things, isKnown = false) => {
      const ask = async ({ source, identity }: Pointed): Promise<Told> => {
        if (source === passages) {
          const [by, said] = [saidBy(latest.current.entries, identity), readPassage(identity)]
          return by === null || said === null
            ? DOUBT
            : { now: pointedPassage(source, { ...said, by }, '', null) }
        }
        const answer = await driver.locateMention(session, { source, identity })
        if (answer.outcome !== 'succeeded') return DOUBT
        return answer.body.thing === null ? GONE : { now: pointedOfThing(answer.body.thing) }
      }
      const check = async (thing: Pointed): Promise<void> => {
        const settle = (told: Told): void => {
          const isLeft = isKnown && 'doubt' in told
          if (!isLeft && latest.current.session === session) field.current?.settle(thing, told)
        }
        const late = setTimeout(() => settle(DOUBT), LONG_MS)
        const told = await ask(thing)
        clearTimeout(late)
        settle(told)
      }
      const once = new Map(things.map(each => [JSON.stringify([each.source, each.identity]), each]))
      for (const thing of once.values()) void check(thing)
    },
    [field, driver, session, passages],
  )
}
