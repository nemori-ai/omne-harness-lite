import { InlineNotice, Switch } from '@omne-harness/ui-kit'
import { useEffect, useId, useRef, useSyncExternalStore } from 'react'
import type { LookingChoice } from '../model/looking-choice.ts'

/** Whether what is on show goes along with what the person says: theirs alone, wherever they sign in. */
export function LookingSetting({ choice }: Readonly<{ choice: LookingChoice }>) {
  const { wanted, shown, isSaving, failure } = useSyncExternalStore(choice.subscribe, choice.read)
  const [title, purpose] = [useId(), useId()]
  const row = useRef<HTMLDivElement>(null)
  // The settings are drawn once and hidden: opening them brings this into view.
  useEffect(() => {
    if (row.current === null || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(seen => {
      if (seen.some(({ isIntersecting }) => isIntersecting)) choice.refresh()
    })
    observer.observe(row.current)
    return () => observer.disconnect()
  }, [choice])
  return (
    <>
      <div ref={row} className="omne-looking-setting">
        <div>
          <strong id={title}>说话时带上正看着的文件</strong>
          <p id={purpose}>
            「预览」里正开着哪个文件，发出的话就告诉 Agent 是哪一个，不带内容。关掉之后不再带。
          </p>
        </div>
        <Switch
          aria-labelledby={title}
          aria-describedby={purpose}
          checked={shown === true}
          disabled={wanted === null}
          aria-busy={isSaving}
          onCheckedChange={next => void choice.set(next)}
        />
      </div>
      {failure === null ? null : (
        <InlineNotice tone="caution" role="status">
          <p>{failure}</p>
        </InlineNotice>
      )}
    </>
  )
}
