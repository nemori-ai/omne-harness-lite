import { describe, expect, it } from 'vitest'
import { BEAN_COUNT, MACHINES } from '../src/page/shell/stage/machines.ts'
import { createMachine, type Machine } from '../src/page/shell/stage/machine.ts'

const STAGE = { x: 0, y: 0, w: 800, h: 900 }

/** A machine on a clock of the test's own: frames run when the test lets them, and none is asked for at rest. */
function rig() {
  let now = 1000
  let asked: ((at: number) => void) | undefined
  let fills = 0
  let ink = 0
  let paints = 0
  const surface = {
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    fill: () => {
      fills += 1
      ink += surface.globalAlpha
    },
    clearRect: () => {
      paints += 1
      fills = 0
      ink = 0
    },
    fillStyle: '',
    globalAlpha: 1,
  }
  const machine: Machine = createMachine({
    surface,
    stage: () => STAGE,
    whole: () => ({ w: 1440, h: 900 }),
    ink: () => 'black',
    now: () => now,
    frame(run) {
      asked = run
      return () => (asked = undefined)
    },
  })
  const run = (ms: number): number => {
    let frames = 0
    const until = now + ms
    while (now < until) {
      now += 16
      const next = asked
      asked = undefined
      if (next === undefined) continue
      frames += 1
      next(now)
    }
    return frames
  }
  return {
    machine,
    run,
    fills: () => fills,
    ink: () => ink,
    paints: () => paints,
    asks: () => asked !== undefined,
  }
}

describe('机关的几何', () => {
  it.each(MACHINES.map(({ key, form }) => [key, form] as const))(
    '%s：始终是同一把豆，衔的都是有座位的豆，曲柄转到哪都不出错',
    (_key, form) => {
      for (let phi = -7; phi < 7; phi += 0.5) {
        const points = form.at(phi)
        expect(points).toHaveLength(BEAN_COUNT)
        expect(points.flat().every(Number.isFinite)).toBe(true)
      }
      for (const [from, to, width] of form.links) {
        expect(from).toBeLessThan(BEAN_COUNT)
        expect(to).toBeLessThan(BEAN_COUNT)
        expect(width).toBeGreaterThan(0)
      }
    },
  )
})

describe('机关的钟（timing.md 第 7 节）', () => {
  it('开场五秒以内衔成，十一秒以内自己停下，停下之后一帧也不要', () => {
    const t = rig()
    t.machine.open([1000, 200], 0, false)
    t.run(5000)
    expect(t.fills()).toBe(BEAN_COUNT + MACHINES[0]!.form.links.length)
    t.run(6000)
    expect(t.asks()).toBe(false)
    expect(t.run(3000)).toBe(0)
  })

  it('换一样两秒以内衔成；连着换只认最后一样', () => {
    const t = rig()
    t.machine.open([0, 0], 0, true)
    t.machine.turn(1, false)
    t.run(300)
    t.machine.turn(2, false)
    t.run(2000)
    expect(t.fills()).toBe(BEAN_COUNT + MACHINES[2]!.form.links.length)
  })

  it('登录在等时一直转，有了答复就停', () => {
    const t = rig()
    t.machine.open([0, 0], 0, true)
    expect(t.asks()).toBe(false)
    t.machine.wait(true)
    expect(t.run(8000)).toBeGreaterThan(490)
    t.machine.wait(false)
    t.run(6000)
    expect(t.asks()).toBe(false)
  })

  it('敲一个字走一齿，走完就停', () => {
    const t = rig()
    t.machine.open([0, 0], 0, true)
    t.machine.tooth()
    expect(t.run(1000)).toBeGreaterThan(3)
    expect(t.asks()).toBe(false)
  })

  it('拖着能拨动，松手靠惯性转一会儿再停', () => {
    const t = rig()
    t.machine.open([0, 0], 0, true)
    t.machine.hold(true)
    t.machine.drag(30)
    t.run(100)
    t.machine.hold(false)
    expect(t.run(6000)).toBeGreaterThan(20)
    expect(t.asks()).toBe(false)
  })

  it('登录成功后散场 0.9 秒：豆淡尽，说一声走了，之后什么都不画', () => {
    const t = rig()
    let gone = 0
    t.machine.open([0, 0], 0, true)
    t.machine.leave(
      [
        [20, 200],
        [20, 240],
      ],
      () => (gone += 1),
    )
    t.run(600)
    expect(gone).toBe(0)
    expect(t.fills()).toBeGreaterThanOrEqual(BEAN_COUNT)
    t.run(290)
    expect(t.ink()).toBeLessThan(1)
    t.run(60)
    expect(gone).toBe(1)
    expect(t.asks()).toBe(false)
    t.machine.tooth()
    t.machine.wait(true)
    expect(t.asks()).toBe(false)
  })

  it('换了明暗或窗口大小：静着就当场补画一次，动着等下一帧，撤下之后不画', () => {
    const t = rig()
    const painted = (act: () => void): number => {
      const before = t.paints()
      act()
      return t.paints() - before
    }
    t.machine.open([0, 0], 0, true)
    expect(painted(() => t.machine.redraw())).toBe(1)
    expect(t.asks()).toBe(false)
    t.machine.tooth()
    expect(painted(() => t.machine.redraw())).toBe(0)
    t.machine.stop()
    expect(painted(() => t.machine.redraw())).toBe(0)
  })

  it('减弱动效：开场与换一样都直接站好，不要一帧', () => {
    const t = rig()
    t.machine.open([500, 100], 3, true)
    expect(t.fills()).toBe(BEAN_COUNT + MACHINES[3]!.form.links.length)
    t.machine.turn(4, true)
    expect(t.fills()).toBe(BEAN_COUNT + MACHINES[4]!.form.links.length)
    expect(t.asks()).toBe(false)
  })
})
