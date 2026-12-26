import { Button } from '@omne-harness/ui-kit'
import { useEffect, useState, type RefObject } from 'react'
import { pointedOfThing } from '../model/mention-list.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import type { Pointed, Words } from '../model/words.ts'
import type { WordsEditor } from './words-editor.ts'

type Moved = Readonly<{ was: Pointed; now: Pointed }>

type MovedProps = Readonly<{
  words: Words
  driver: SessionDriver
  session: string
  field: RefObject<WordsEditor | null>
}>

const movedIn = ({ chips }: Words): string =>
  JSON.stringify([
    ...new Set(
      chips.flatMap(({ pointed: { source, identity }, refusal }) =>
        refusal?.movedTo === undefined ? [] : [JSON.stringify([source, identity, refusal.movedTo])],
      ),
    ),
  ])

/** Offers, for a thing that was not taken because it is elsewhere now, the one it has become. */
export function MovedThings({ words, driver, session, field }: MovedProps) {
  const [found, setFound] = useState<ReadonlyMap<string, Pointed>>(new Map())
  const asked = movedIn(words)
  useEffect(() => {
    let isWanted = true
    setFound(new Map())
    for (const key of JSON.parse(asked) as string[]) {
      const [source = '', , identity = ''] = JSON.parse(key) as string[]
      void driver.locateMention(session, { source, identity }).then(answer => {
        const thing = answer.outcome === 'succeeded' ? answer.body.thing : null
        if (isWanted && thing !== null)
          setFound(known => new Map([...known, [key, pointedOfThing(thing)]]))
      })
    }
    return () => {
      isWanted = false
    }
  }, [asked, driver, session])
  const moved = (JSON.parse(asked) as string[]).flatMap((key): readonly Moved[] => {
    const [source, identity] = JSON.parse(key) as string[]
    const was = words.chips.find(
      ({ pointed }) => pointed.source === source && pointed.identity === identity,
    )?.pointed
    const now = found.get(key)
    return was === undefined || now === undefined ? [] : [{ was, now }]
  })
  return moved.map(({ was, now }) => (
    <p className="omne-composer-note" role="status" key={was.identity}>
      {was.name} 现在是 {now.name}
      <Button
        variant="link"
        size="compact"
        onClick={() => {
          field.current?.focus()
          field.current?.exchange(was, now)
        }}
      >
        换成新的
      </Button>
    </p>
  ))
}
