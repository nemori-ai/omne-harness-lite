import { BackIcon, ChoiceList, ChoiceRow, IconButton } from '@omne-harness/ui-kit'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { emptySlideWheel, slideAfterWheel, slideWheel } from './slide-wheel.ts'

export function slideStep(at: number, count: number, key: string): number {
  const last = Math.max(0, count - 1)
  const current = Math.max(0, Math.min(last, at))
  if (key === 'Home') return 0
  if (key === 'End') return last
  if (key === 'ArrowRight' || key === 'PageDown') return Math.min(last, current + 1)
  if (key === 'ArrowLeft' || key === 'PageUp') return Math.max(0, current - 1)
  return current
}

export function fitSlide(width: number, height: number, boxWidth: number, boxHeight: number) {
  if (width <= 0 || height <= 0 || boxWidth <= 0 || boxHeight <= 0) return undefined
  const scale = Math.min(boxWidth / width, boxHeight / height)
  return { width: width * scale, height: height * scale }
}

export function SlideReader({
  slides,
  chosen,
  select,
  article,
  name,
}: Readonly<{
  slides: readonly string[]
  chosen: number
  select: (index: number) => void
  article: RefObject<HTMLElement | null>
  name: string
}>) {
  const stage = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  const [image, setImage] = useState({ source: '', width: 0, height: 0 })
  const at = slideStep(chosen, slides.length, '')
  const current = useRef({ at, count: slides.length, select })
  current.current = { at, count: slides.length, select }
  const source = slides[at]
  const size =
    image.source === source ? fitSlide(image.width, image.height, box.width, box.height) : undefined
  useEffect(() => {
    const element = stage.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setBox({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const element = stage.current
    if (!element) return
    let gesture = emptySlideWheel()
    const wheel = (event: WheelEvent) => {
      const result = slideWheel(gesture, {
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        time: event.timeStamp,
      })
      gesture = result.state
      if (!result.handled) return
      event.preventDefault()
      if (result.step !== 0) {
        const { at, count, select } = current.current
        const next = slideAfterWheel(at, count, result.step)
        if (next !== at) select(next)
      }
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [slides])
  if (source === undefined) return <p role="status">此文件没有幻灯片。</p>
  return (
    <section className="omne-slide-reader" aria-label={`${name} 幻灯片`}>
      <div className="omne-slide-layout">
        <ChoiceList
          label="幻灯片"
          value={String(at)}
          onValueChange={value => select(Number(value))}
          className="omne-slide-thumbnails"
        >
          {slides.map((slide, index) => (
            <ChoiceRow
              key={index}
              value={String(index)}
              className="omne-slide-thumbnail"
              label={
                <span className="omne-slide-thumbnail-content">
                  <img src={slide} alt="" loading="lazy" />
                  <span>第 {index + 1} 页</span>
                </span>
              }
            />
          ))}
        </ChoiceList>
        <div className="omne-slide-workspace">
          <div className="omne-slide-position">
            <IconButton
              label="上一页"
              disabled={at === 0}
              onClick={() => select(slideStep(at, slides.length, 'PageUp'))}
            >
              <BackIcon aria-hidden="true" />
            </IconButton>
            <span aria-live="polite">
              第 {at + 1} / {slides.length} 页
            </span>
            <IconButton
              label="下一页"
              disabled={at === slides.length - 1}
              onClick={() => select(slideStep(at, slides.length, 'PageDown'))}
            >
              <BackIcon aria-hidden="true" className="omne-slide-forward" />
            </IconButton>
          </div>
          <div ref={stage} className="omne-slide-stage">
            <article
              ref={article}
              className="omne-slide-page"
              aria-label={`${name} 第 ${at + 1} 页`}
              tabIndex={0}
              onKeyDown={event => {
                if (
                  !['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(
                    event.key,
                  )
                )
                  return
                event.preventDefault()
                select(slideStep(at, slides.length, event.key))
              }}
            >
              <img
                src={source}
                alt={`幻灯片 ${at + 1}`}
                style={size}
                onLoad={event => {
                  const node = event.currentTarget
                  setImage({ source, width: node.naturalWidth, height: node.naturalHeight })
                }}
              />
            </article>
          </div>
        </div>
      </div>
    </section>
  )
}
