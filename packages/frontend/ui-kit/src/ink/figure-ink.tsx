import { useEffect, useRef } from 'react'

import { cn } from '../lib/utils.ts'
import { type FigureBody, type Frame, type Tone } from './body.ts'
import { InkCanvas, OWN_PAPER, REACH } from './ink-canvas.ts'

const toneOf = (frame: Frame, tone: Tone): Frame => ({
  marks: frame.marks.filter(mark => mark.tone === tone),
  wash: tone === 'ink' ? frame.wash : 0,
})

function Paper({
  body,
  size,
  tone,
  className,
  ...rest
}: {
  readonly body: FigureBody
  readonly size: number
  readonly tone: Tone | undefined
  readonly className: string
  readonly 'data-figure-ink'?: ''
  readonly 'data-figure-count'?: ''
}): React.JSX.Element {
  const paper = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = paper.current
    if (canvas === null) return undefined
    const ink = new InkCanvas(canvas, size, OWN_PAPER)
    const shown = tone === 'amber' ? undefined : body.showInk()
    const unsubscribe = body.subscribe(frame => {
      ink.draw(tone === undefined ? frame : toneOf(frame, tone))
    })
    return () => {
      shown?.()
      unsubscribe()
      ink.dispose()
    }
  }, [body, size, tone])

  const side = size * REACH
  const inset = (size - side) / 2
  return (
    <span className={className} style={{ width: size, height: size }} aria-hidden="true" {...rest}>
      <canvas
        ref={paper}
        className="omne-figure-paper"
        style={{ left: inset, top: inset, width: side, height: side }}
      />
    </span>
  )
}

export function FigureInk({
  body,
  size,
  tone,
  className,
}: {
  readonly body: FigureBody
  readonly size: number
  readonly tone?: 'ink' | undefined
  readonly className?: string
}): React.JSX.Element {
  return (
    <Paper
      body={body}
      size={size}
      tone={tone}
      className={cn('omne-figure-ink', className)}
      data-figure-ink=""
    />
  )
}

export function FigureCount({
  body,
  size,
}: {
  readonly body: FigureBody
  readonly size: number
}): React.JSX.Element {
  return (
    <Paper
      body={body}
      size={size}
      tone="amber"
      className="omne-figure-count"
      data-figure-count=""
    />
  )
}
