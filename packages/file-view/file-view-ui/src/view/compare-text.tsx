import { useEffect, useRef, useState } from 'react'

export type TwoTextsShown = Readonly<{
  before: string
  after: string
  name: string
  language: string
  isBeside: boolean
}>

const withoutLastEnd = (text: string): string => text.replace(/\r?\n$/u, '')
const withPlainEnds = (text: string): string => text.replace(/\r\n?/gu, '\n')

/** What two texts differ in that nobody would see by looking at them; null when it can be seen. */
function unseen(before: string, after: string): string | null {
  if (before === after) return '两边一样。'
  const [old, now] = [withPlainEnds(before), withPlainEnds(after)]
  if (old === now) return '只有换行符不一样。'
  if (withoutLastEnd(before) === withoutLastEnd(after)) return '只有末尾的换行不一样。'
  return withoutLastEnd(old) === withoutLastEnd(now) ? '只有换行符和末尾的换行不一样。' : null
}

/** Two versions of a text as one: what was put in and what was taken out. */
export function CompareText({ before, after, ...rest }: TwoTextsShown) {
  const said = unseen(before, after)
  return said === null ? (
    <Compared before={withoutLastEnd(before)} after={withoutLastEnd(after)} {...rest} />
  ) : (
    <p role="status">{said}</p>
  )
}

function Compared({ before, after, name, language, isBeside }: TwoTextsShown) {
  const place = useRef<HTMLDivElement>(null)
  const [standing, stand] = useState<'opening' | 'open' | 'failed'>('opening')
  useEffect(() => {
    let isLive = true
    let close: (() => void) | undefined
    void import('./compare-editor.ts').then(
      ({ openCompare }) => {
        if (!isLive || place.current === null) return
        close = openCompare(place.current, { before, after, name, language, isBeside })
        stand('open')
      },
      () => (isLive ? stand('failed') : undefined),
    )
    return () => {
      isLive = false
      close?.()
    }
  }, [before, after, name, language, isBeside])
  return (
    <>
      <div ref={place} className="omne-compare" />
      {standing === 'open' ? null : (
        <>
          {standing === 'failed' ? <p role="status">现在比较不了，下面是之后的样子。</p> : null}
          <pre className="omne-media-plain">{after}</pre>
        </>
      )}
    </>
  )
}
