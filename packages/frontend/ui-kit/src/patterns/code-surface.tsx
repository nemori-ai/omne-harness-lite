import { useId, useLayoutEffect, useRef, useState } from 'react'

import { CopyButton } from './ai/copy-button.tsx'
import { DisclosureTrigger } from './disclosure.tsx'

const ROUNDING = 0.5

function textHeight(pre: HTMLElement): number {
  const range = document.createRange()
  range.selectNodeContents(pre)
  return range.getBoundingClientRect().height
}

function roomOf(pre: HTMLElement): number {
  const style = getComputedStyle(pre)
  const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom)
  return pre.clientHeight - (Number.isFinite(padding) ? padding : 0) + ROUNDING
}

export function useCapped(node: React.RefObject<HTMLPreElement | null>, text: string): boolean {
  const [capped, setCapped] = useState(false)
  useLayoutEffect(() => {
    const pre = node.current
    if (pre === null) return
    const measure = (): void => {
      if (pre.dataset['whole'] === 'true') return
      setCapped(pre.scrollHeight > pre.clientHeight || textHeight(pre) > roomOf(pre))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(pre)
    return () => observer.disconnect()
  }, [node, text])
  return capped
}

export function CodeSurface({
  name,
  text,
  copy,
  tail = false,
  ...rest
}: {
  readonly name: string
  readonly text: string
  readonly tail?: boolean

  readonly copy?: {
    readonly label: string
    readonly copiedLabel: string
    readonly failedLabel: string
  }
  readonly 'data-testid'?: string
}): React.JSX.Element {
  const pre = useRef<HTMLPreElement>(null)
  const [whole, setWhole] = useState(false)
  const capped = useCapped(pre, text)
  const region = useId()
  return (
    <div className="code-surface">
      <div className="code-surface-header">
        <span className="code-surface-name">{name}</span>
        {copy !== undefined && (
          <CopyButton
            value={text}
            label={copy.label}
            copiedLabel={copy.copiedLabel}
            failedLabel={copy.failedLabel}
          />
        )}
      </div>
      <pre
        ref={pre}
        id={region}
        data-capped={capped && !whole ? 'true' : undefined}
        data-whole={whole ? 'true' : undefined}
        data-tail={tail ? 'true' : undefined}
        {...rest}
      >
        {text}
      </pre>
      {capped || whole ? (
        <div className="code-surface-more">
          <DisclosureTrigger
            open={whole}
            controls={region}
            onToggle={() => setWhole(!whole)}
            size="compact"
          >
            <span>{whole ? '收起' : '看全部'}</span>
          </DisclosureTrigger>
        </div>
      ) : null}
    </div>
  )
}
