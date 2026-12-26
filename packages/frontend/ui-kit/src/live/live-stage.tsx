import type { HTMLAttributes, ReactNode, RefObject } from 'react'
import { useSettleCue } from '../motion/motion.ts'
import type { DataAttributes } from '../patterns/ai/data-attributes.ts'
import { LoadingState } from '../patterns/loading-state.tsx'
import type { Link } from './follow.ts'

export type StageWords = Readonly<Record<'reading' | 'away' | 'closed' | 'refused', string>>

export function LiveStage({
  stage,
  canvas,
  size,
  tone,
  link,
  label,
  words,
  fits = false,
  picture,
  over,
  children,
  ...part
}: Readonly<{
  stage: RefObject<HTMLDivElement | null>
  canvas: RefObject<HTMLCanvasElement | null>
  size: Readonly<{ width: number; height: number }> | null
  tone: 'watching' | 'mine' | 'locked'
  link: Link
  label: string
  words: StageWords
  fits?: boolean
  picture?: HTMLAttributes<HTMLCanvasElement>
  over?: ReactNode
  children?: ReactNode
}> &
  DataAttributes) {
  useSettleCue(stage, tone)
  const ratio = size === null ? null : size.width / size.height
  const shape = ratio === null ? {} : { aspectRatio: ratio, '--omne-live-ratio': ratio }
  const shown = (
    <div
      {...(fits ? { style: shape } : { ref: stage })}
      className="omne-live-stage"
      data-tone={tone}
      data-link={link}
      data-fits={fits}
      {...part}
    >
      <div className="omne-live-whole" {...(fits ? {} : { style: shape })}>
        <canvas
          ref={canvas}
          className="omne-live-picture"
          role="img"
          aria-label={label}
          {...picture}
        />
        {over}
      </div>
      {children}
      {link === 'reading' ? <LoadingState label={words.reading} /> : null}
      {link === 'reading' || link === 'live' ? null : (
        <p className="omne-live-veil" role="status">
          {words[link]}
        </p>
      )}
    </div>
  )
  return fits ? (
    <div ref={stage} className="omne-live-room">
      {shown}
    </div>
  ) : (
    shown
  )
}

const ROOM_FOR_WORDS = 0.7

export function AgentMark({
  left,
  top,
  children = 'agent',
  ...facts
}: Readonly<{ left: number; top: number; children?: ReactNode }> & DataAttributes) {
  const isBefore = left > ROOM_FOR_WORDS
  const where = {
    ...(isBefore ? { right: `${String(100 - left * 100)}%` } : { left: `${String(left * 100)}%` }),
    top: `${String(top * 100)}%`,
  }
  return (
    <span className="omne-live-agent" data-before={isBefore} style={where} {...facts}>
      {children}
    </span>
  )
}
