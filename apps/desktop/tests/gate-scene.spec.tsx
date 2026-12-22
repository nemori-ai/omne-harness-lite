// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ShellLoginState } from '@omne-harness/shell-contract'
import type { Machine } from '../src/page/shell/stage/machine.ts'

const calls = vi.hoisted(() => ({
  machine: undefined as undefined | Record<keyof Machine, ReturnType<typeof vi.fn>>,
}))
const downloads = vi.hoisted(() => ({ count: 0 }))
vi.mock('../src/page/shell/stage/machine.ts', () => {
  downloads.count += 1
  return {
    createMachine: () =>
      (calls.machine = {
        open: vi.fn(),
        turn: vi.fn(),
        tooth: vi.fn(),
        wait: vi.fn(),
        look: vi.fn(),
        drag: vi.fn(),
        hold: vi.fn(),
        leave: vi.fn(),
        redraw: vi.fn(),
        stop: vi.fn(),
      }),
  }
})
import { GateScene } from '../src/page/shell/stage/gate-scene.tsx'

let reduced = false
beforeEach(() => {
  reduced = false
  calls.machine = undefined
  vi.stubGlobal('matchMedia', () => ({
    matches: reduced,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform: () => undefined,
  } as never)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const settle = () => act(async () => void (await new Promise(done => setTimeout(done, 20))))
const stage = () => document.querySelector<HTMLElement>('.shell-stage')

async function shown(login: ShellLoginState) {
  const scene = (state: ShellLoginState) => (
    <>
      <GateScene login={state} layout="narrow" />
      <input aria-label="登录名" />
      <input aria-label="密码" type="password" />
    </>
  )
  const view = render(scene(login))
  if (login === 'signed-in') await settle()
  else await waitFor(() => expect(calls.machine).toBeDefined())
  const become = async (state: ShellLoginState) => {
    view.rerender(scene(state))
    await settle()
  }
  return { become }
}

it('已经登录的人看不到台，也不下载画机关的代码', async () => {
  await shown('signed-in')
  expect(stage()).toBeNull()
  expect(downloads.count).toBe(0)
})

describe('在门前', () => {
  beforeAll(() => import('../src/page/shell/stage/gate-stage.tsx'), 60_000)

  it('在门前开场；登录在等时转，答复回来就停；成了散场，散完撤下', async () => {
    const t = await shown('signed-out')
    const machine = calls.machine!
    expect(machine.open).toHaveBeenCalledOnce()
    expect(stage()?.dataset['layout']).toBe('narrow')
    await t.become('signing-in')
    expect(machine.wait).toHaveBeenLastCalledWith(true)
    await t.become('signed-out')
    expect(machine.wait).toHaveBeenLastCalledWith(false)
    await t.become('signing-in')
    await t.become('signed-in')
    expect(machine.leave).toHaveBeenCalledOnce()
    expect(stage()?.inert).toBe(true)
    act(() => machine.leave!.mock.calls[0]![1]())
    expect(stage()).toBeNull()
    expect(machine.stop).toHaveBeenCalledOnce()
  })

  it('敲登录名走一齿，敲密码不动', async () => {
    await shown('signed-out')
    fireEvent.input(screen.getByLabelText('密码'), { target: { value: '秘' } })
    expect(calls.machine!.tooth).not.toHaveBeenCalled()
    fireEvent.input(screen.getByLabelText('登录名'), { target: { value: '甲' } })
    expect(calls.machine!.tooth).toHaveBeenCalledOnce()
  })

  it('点台面换下一样，拖着是拨动；圆点能点，也能用方向键换', async () => {
    await shown('signed-out')
    const room = document.querySelector<HTMLElement>('.shell-stage-room')!
    room.setPointerCapture = () => undefined
    const selected = () => screen.getByRole('tab', { selected: true }).getAttribute('aria-label')
    expect(selected()).toBe('木鸢')
    fireEvent.pointerDown(room, { button: 0, clientX: 10 })
    fireEvent.pointerUp(room)
    expect(selected()).toBe('流马')
    fireEvent.pointerDown(room, { button: 0, clientX: 10 })
    fireEvent.pointerMove(room, { clientX: 60 })
    fireEvent.pointerUp(room)
    expect(calls.machine!.drag).toHaveBeenCalledWith(50)
    expect(selected()).toBe('流马')
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' })
    expect(selected()).toBe('游龙')
    fireEvent.click(screen.getByRole('tab', { name: '兵阵' }))
    expect(calls.machine!.turn).toHaveBeenLastCalledWith(6, false)
  })

  it('减弱动效：直接站好，等待时不转，登录成功立刻撤下', async () => {
    reduced = true
    const t = await shown('signed-out')
    expect(calls.machine!.open).toHaveBeenCalledWith(expect.anything(), 0, true)
    await t.become('signing-in')
    expect(calls.machine!.wait).not.toHaveBeenCalledWith(true)
    await t.become('signed-in')
    expect(stage()).toBeNull()
  })
})
