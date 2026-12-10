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

function bringInSight(swiper: Strip, at: number): void {
  const item = swiper.slides[at]?.getBoundingClientRect()
  if (item === undefined) return
  const room = swiper.el.getBoundingClientRect()
  const fade = Number.parseFloat(getComputedStyle(swiper.wrapperEl).paddingInlineEnd) || 0
  const short = at === 0 ? 0 : fade
  const move =
    item.left < room.left + short
      ? room.left + short - item.left
      : item.right > room.right - fade
        ? room.right - fade - item.right
        : 0
  if (move === 0) return
  const to = Math.max(
    swiper.maxTranslate(),
    Math.min(swiper.minTranslate(), swiper.translate + move),
  )
  swiper.translateTo(to, SETTLE_MS)
}

export function SlideStrip({
  at,
  label,
  role,
  className,
  ref,
  children,
}: {
  readonly at?: number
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
  const [more, setMore] = useState({ before: false, after: false })
  const look = (swiper: Strip): void =>
    setMore(was => {
      const now = { before: !swiper.isBeginning, after: !swiper.isEnd }
      return was.before === now.before && was.after === now.after ? was : now
    })
  const items = Children.toArray(children)
  const count = items.length
  useEffect(() => {
    const swiper = strip.current
    if (swiper === null || swiper.destroyed) return
    swiper.update()
    if (at !== undefined && at >= 0) bringInSight(swiper, at)
    look(swiper)
  }, [at, count])
  return (
    <Swiper
      className={cn('omne-slide-strip', className)}
      role={role}
      aria-label={label}
      data-more-before={more.before}
      data-more-after={more.after}
      modules={MODULES}
      slidesPerView="auto"
      freeMode={FREE}
      mousewheel={WHEEL}
      threshold={DRAG_THRESHOLD}
      resistanceRatio={0}
      watchOverflow
      observer
      observeSlideChildren
      onObserverUpdate={look}
      onSwiper={swiper => {
        strip.current = swiper
        setElement(swiper.el)
        look(swiper)
      }}
      onProgress={look}
      onResize={look}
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
