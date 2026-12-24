import { Children, useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { FreeMode, Mousewheel } from 'swiper/modules'
import { Swiper, SwiperSlide } from 'swiper/react'
import type { Swiper as Strip } from 'swiper/types'

import { cn } from '../lib/utils.ts'

const MODULES = [FreeMode, Mousewheel]
const FREE = { enabled: true, momentum: false, momentumBounce: false }
const WHEEL = { forceToAxis: false }
const DRAG_THRESHOLD = 6

const SETTLE_MS = 200

export type InSight = number | ((strip: HTMLElement) => Element | null)

function bringInSight(swiper: Strip, at: InSight): void {
  const element = typeof at === 'number' ? swiper.slides[at] : at(swiper.el)
  const item = element?.getBoundingClientRect()
  if (item === undefined) return
  const room = swiper.el.getBoundingClientRect()
  const fade = Number.parseFloat(getComputedStyle(swiper.wrapperEl).paddingInlineEnd) || 0
  const move =
    item.left < room.left + fade
      ? room.left + fade - item.left
      : item.right > room.right - fade
        ? room.right - fade - item.right
        : 0
  const to = Math.max(
    swiper.maxTranslate(),
    Math.min(swiper.minTranslate(), swiper.translate + move),
  )
  if (to !== swiper.translate) swiper.translateTo(to, SETTLE_MS)
}

function holdAtEdge(swiper: Strip): void {
  const drag = (swiper as unknown as { touchEventsData: { startTranslate: number } })
    .touchEventsData
  const asked = swiper.touches.diff + drag.startTranslate
  const edge =
    asked > swiper.minTranslate()
      ? swiper.minTranslate()
      : asked < swiper.maxTranslate()
        ? swiper.maxTranslate()
        : null
  if (edge === null) return
  swiper.touches.startX = swiper.touches.currentX
  drag.startTranslate = edge
}

export function SlideStrip({
  at,
  label,
  role,
  className,
  ref,
  children,
}: {
  readonly at?: InSight
  readonly label: string
  readonly role?: 'tablist' | 'group' | 'list'
  readonly className?: string
  readonly ref?: Ref<HTMLElement>
  readonly children: ReactNode
}): React.JSX.Element {
  const strip = useRef<Strip | null>(null)
  const [element, setElement] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (ref == null) return undefined
    if (typeof ref === 'function') ref(element)
    else ref.current = element
    return () => {
      if (typeof ref === 'function') ref(null)
      else ref.current = null
    }
  }, [ref, element])
  const look = (swiper: Strip): void => {
    const mark = swiper.wrapperEl.dataset
    const before = String(!swiper.isBeginning)
    const after = String(!swiper.isEnd)
    if (mark['moreBefore'] !== before) mark['moreBefore'] = before
    if (mark['moreAfter'] !== after) mark['moreAfter'] = after
  }
  const settle = (swiper: Strip): void => {
    if (at !== undefined && at !== -1) bringInSight(swiper, at)
    look(swiper)
  }
  const items = Children.toArray(children)
  const count = items.length
  useEffect(() => {
    const swiper = strip.current
    if (swiper === null || swiper.destroyed) return
    swiper.update()
    settle(swiper)
  }, [at, count])
  return (
    <Swiper
      className={cn('omne-slide-strip', className)}
      role={role}
      aria-label={label}
      modules={MODULES}
      slidesPerView="auto"
      freeMode={FREE}
      mousewheel={WHEEL}
      threshold={DRAG_THRESHOLD}
      resistanceRatio={0}
      watchOverflow
      observer
      observeSlideChildren
      onObserverUpdate={settle}
      onSwiper={swiper => {
        strip.current = swiper
        setElement(swiper.el)
        look(swiper)
      }}
      onProgress={look}
      onSliderMove={holdAtEdge}
      onResize={settle}
    >
      {items.map((item, index) => (
        <SwiperSlide
          key={(item as { key?: string | null }).key ?? index}
          className="omne-slide-strip-item"
        >
          {item}
        </SwiperSlide>
      ))}
    </Swiper>
  )
}
