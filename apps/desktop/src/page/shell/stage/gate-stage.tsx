import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DotPager, useReducedMotion, type PagerDot } from '@omne-harness/ui-kit'
import { MACHINES } from './machines.ts'
import { createMachine, type Machine } from './machine.ts'
import type { Box, Spot } from './ink-shapes.ts'

export type StagePhase = 'open' | 'waiting' | 'leaving'

const SHARPEST = 1.75
const TAP = 5
const DOTS: readonly PagerDot[] = MACHINES.map(({ key, form }) => ({
  key,
  label: form.name,
  mark: 'quiet',
}))

const spotOf = (element: Element): Spot => {
  const box = element.getBoundingClientRect()
  return [box.left + box.width / 2, box.top + box.height / 2]
}

/** The gap of the figure on the gate: up and to the right of its middle. */
function mouth(): Spot {
  const seat = document.querySelector('[data-figure-seat="gate"]')
  if (seat === null) return [window.innerWidth, 0]
  const [x, y] = spotOf(seat)
  const gap = seat.getBoundingClientRect().width / 3
  return [x + gap, y - gap]
}

/** Where the beans go once the app is there: the places in the navigation. */
const placesInApp = (): Spot[] =>
  [...document.querySelectorAll('.shell-sidebar .shell-nav-link svg')].map(spotOf)

function useMachine(room: React.RefObject<HTMLElement | null>) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [machine, setMachine] = useState<Machine | null>(null)
  useLayoutEffect(() => {
    const [surface, stage] = [canvas.current, room.current]
    const pen = surface?.getContext('2d')
    if (surface === null || stage === null || pen == null) return undefined
    let ink = ''
    let box: Box = { x: 0, y: 0, w: 1, h: 1 }
    const readInk = (): void => {
      ink = getComputedStyle(surface).color
    }
    const fit = (): void => {
      const sharp = Math.min(SHARPEST, window.devicePixelRatio || 1)
      surface.width = Math.round(window.innerWidth * sharp)
      surface.height = Math.round(window.innerHeight * sharp)
      pen.setTransform(sharp, 0, 0, sharp, 0, 0)
      const { left, top, width, height } = stage.getBoundingClientRect()
      box = { x: left, y: top, w: width, h: height }
    }
    readInk()
    fit()
    const made = createMachine({
      surface: pen,
      stage: () => box,
      whole: () => ({ w: window.innerWidth, h: window.innerHeight }),
      ink: () => ink,
      now: () => performance.now(),
      frame(run) {
        const asked = requestAnimationFrame(run)
        return () => cancelAnimationFrame(asked)
      },
    })
    const again = (refresh: () => void) => (): void => {
      refresh()
      made.redraw()
    }
    const themed = new MutationObserver(again(readInk))
    themed.observe(document.documentElement, { attributeFilter: ['data-theme'] })
    const resized = new ResizeObserver(again(fit))
    resized.observe(stage)
    resized.observe(surface)
    setMachine(made)
    return () => {
      themed.disconnect()
      resized.disconnect()
      made.stop()
      surface.width = 0
      surface.height = 0
    }
  }, [room])
  return { canvas, machine }
}

/** Letters typed into the login name turn the crank a tooth each; the password never moves it. */
function useTeeth(machine: Machine | null): void {
  useEffect(() => {
    if (machine === null) return undefined
    const typed = ({ target }: Event): void => {
      if (target instanceof HTMLInputElement && target.type !== 'password') machine.tooth()
    }
    document.addEventListener('input', typed)
    return () => document.removeEventListener('input', typed)
  }, [machine])
}

/** The hand over the stage: it turns the head, drags the crank, and a tap asks for the next machine. */
function useHand(machine: Machine | null, still: boolean, next: () => void) {
  const grab = useRef<{ x: number; far: number } | null>(null)
  if (machine === null) return {}
  const release = (tap: boolean): void => {
    if (grab.current === null) return
    const { far } = grab.current
    grab.current = null
    machine.hold(false)
    if (tap && far < TAP) next()
  }
  return {
    onPointerMove(event: React.PointerEvent<HTMLElement>) {
      if (still) return
      const box = event.currentTarget.getBoundingClientRect()
      machine.look([
        (event.clientX - box.left) / box.width - 0.5,
        (event.clientY - box.top) / box.height - 0.5,
      ])
      if (grab.current === null) return
      const by = event.clientX - grab.current.x
      grab.current = { x: event.clientX, far: grab.current.far + Math.abs(by) }
      machine.drag(by)
    },
    onPointerDown(event: React.PointerEvent<HTMLElement>) {
      if (event.button !== 0) return
      grab.current = { x: event.clientX, far: 0 }
      event.currentTarget.setPointerCapture(event.pointerId)
      machine.hold(true)
    },
    onPointerUp: () => release(true),
    onPointerCancel: () => release(false),
    onPointerLeave: () => still || machine.look([0, 0]),
  }
}

/**
 * The stage beside the login gate (visual-standard M15). It keeps nobody waiting: the gate works without it, it
 * comes in its own chunk, and once the app is there it only lets the beans go home, over everything and in no
 * one's way.
 */
export default function GateStage({
  phase,
  gone,
}: {
  readonly phase: StagePhase
  readonly gone: () => void
}): React.JSX.Element {
  const still = useReducedMotion()
  const room = useRef<HTMLDivElement>(null)
  const { canvas, machine } = useMachine(room)
  const [at, setAt] = useState(0)
  const now = useRef({ at, still, phase, gone })
  useLayoutEffect(() => {
    now.current = { at, still, phase, gone }
  })
  useEffect(() => {
    if (machine !== null && now.current.phase !== 'leaving')
      machine.open(mouth(), now.current.at, still)
  }, [machine, still])
  useEffect(() => {
    if (machine === null) return
    if (phase !== 'leaving') machine.wait(phase === 'waiting' && !still)
    else if (now.current.still) now.current.gone()
    else machine.leave(placesInApp(), () => now.current.gone())
  }, [machine, phase, still])
  useTeeth(phase === 'open' && !still ? machine : null)
  const turnTo = (index: number): void => {
    setAt(index)
    machine?.turn(index, still)
  }
  const hand = useHand(machine, still, () => turnTo((at + 1) % MACHINES.length))
  const { form, key } = MACHINES[at]!
  return (
    <div className="shell-stage" data-phase={phase} inert={phase === 'leaving'}>
      <canvas ref={canvas} className="shell-stage-ink" aria-hidden="true" />
      <div ref={room} className="shell-stage-room" {...hand}>
        <p key={key} className="shell-stage-words" aria-hidden="true">
          <b>{form.name}</b>
          <span>{form.quote}</span>
        </p>
      </div>
      <DotPager
        className="shell-stage-dots"
        label="换一样机关"
        dots={DOTS}
        current={key}
        onCurrentChange={next => turnTo(MACHINES.findIndex(machine => machine.key === next))}
      />
      <div className="shell-drag-strip" aria-hidden="true" />
    </div>
  )
}
