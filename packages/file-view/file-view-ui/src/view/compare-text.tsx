import { useEffect, useRef, useState } from 'react'

export type TwoTextsShown = Readonly<{
  before: string
  after: string
  name: string
  language: string
  isBeside: boolean
}>

const withoutLastEnd = (text: string): string => text.replace(/\r?\n$/u, '')

/** Two versions of a text as one: what was put in and what was taken out. */
export function CompareText({ before, after, ...rest }: TwoTextsShown) {
  if (before === after) return <p role="status">两边一样。</p>
  const [old, now] = [withoutLastEnd(before), withoutLastEnd(after)]
  return old === now ? (
    <p role="status">只有末尾的换行不一样。</p>
  ) : (
    <Compared before={old} after={now} {...rest} />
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
