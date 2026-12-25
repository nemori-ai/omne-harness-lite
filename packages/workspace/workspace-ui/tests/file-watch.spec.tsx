// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { readTenantText } from '@omne-harness/public-contract'
import {
  StaleNotice,
  watchFiles,
  type FileWatchClient,
  type FileWatchPorts,
} from '@omne-harness/workspace-ui'
import { afterEach, describe, expect, it } from 'vitest'

const tenant = readTenantText(
  JSON.stringify({
    organization: 'org_00000000000000000000000000',
    account: 'acc_00000000000000000000000000',
  }),
)!
const AT = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }
const STALE = '连接断了，看到的可能是旧的。连上后会自己更新。'
const FRAME = { kind: 'changed' as const }
const CHANGE = {
  files: ['src/cart.ts'],
  moved: [{ from: 'old.ts', to: 'src/cart.ts' }],
  by: { kind: 'named', name: 'x', who: 'agent' } as const,
}
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))

type Step = Readonly<{ frame: unknown } | { end: unknown } | { broken: true }>

/** Each opening is a stream the test pushes frames into and ends. */
function setup(ports?: FileWatchPorts) {
  const openings: { push(step: Step): void; opened: unknown; signal: AbortSignal }[] = []
  const observeFiles = (opened: unknown, { signal }: { signal: AbortSignal }) => {
    const steps: Step[] = []
    let wake: (() => void) | undefined
    openings.push({ opened, signal, push: step => (steps.push(step), wake?.()) })
    return (async function* () {
      for (;;) {
        const step = steps.shift()
        if (step === undefined) await new Promise<void>(resolve => (wake = resolve))
        else if ('frame' in step) yield step.frame
        else if ('end' in step) return step.end
        else throw new Error('the connection broke')
      }
    })()
  }
  const client = { observe: { 'observe-files': observeFiles } } as unknown as FileWatchClient
  const timers: { delayMs: number; run: () => void }[] = []
  let back = () => {}
  const said: unknown[] = []
  const stop = watchFiles(
    client,
    AT,
    {
      heard: change => said.push(change ?? 'read again'),
      behind: why => said.push({ behind: why }),
    },
    ports ?? {
      after(delayMs, run) {
        const timer = { delayMs, run }
        timers.push(timer)
        return () => {
          const at = timers.indexOf(timer)
          if (at >= 0) timers.splice(at, 1)
        }
      },
      foreground(run) {
        back = run
        return () => (back = () => {})
      },
    },
  )
  const push = async (step: Step) => {
    openings.at(-1)!.push(step)
    await settle()
  }
  const elapse = async () => {
    const timer = timers.shift()
    timer?.run()
    await settle()
    return timer?.delayMs
  }
  return { openings, timers, said, stop, push, elapse, comeBack: () => back() }
}

describe('watching the files of an instance', () => {
  it('says to read again at the opening and at each frame, with what is known of the change', async () => {
    const w = setup()
    expect(w.openings[0]!.opened).toEqual(AT)
    expect(w.said).toEqual([])
    await w.push({ frame: FRAME })
    await w.push({ frame: { ...FRAME, change: CHANGE } })
    expect(w.said).toEqual(['read again', CHANGE])
  })

  it.each([
    ['breaks', { broken: true }],
    ['ends', { end: { kind: 'ended', reason: 'unavailable' } }],
    ['is not known to have ended', { end: { kind: 'uncertain' } }],
    ['is not ready yet', { end: { kind: 'refused', outcome: 'basis-unavailable' } }],
  ] as const)(
    'that %s says what is shown may be old, opens again, and says to read again once connected',
    async (_name, step) => {
      const w = setup()
      await w.push({ frame: FRAME })
      await w.push(step)
      expect(w.said).toEqual(['read again', { behind: STALE }])
      expect(await w.elapse()).toBe(200)
      expect(w.openings).toHaveLength(2)
      await w.push({ frame: FRAME })
      expect(w.said.slice(2)).toEqual([{ behind: null }, 'read again'])
    },
  )

  it('waits longer each time it cannot connect, and says once that it is behind', async () => {
    const w = setup()
    const waits: unknown[] = []
    for (let time = 0; time < 7; time++) {
      await w.push({ broken: true })
      waits.push(await w.elapse())
    }
    expect(waits).toEqual([400, 800, 1600, 3200, 6400, 10_000, 10_000])
    expect(w.said).toEqual([{ behind: STALE }])
  })

  it.each([
    [{ kind: 'refused', outcome: 'denied' }, '没有权限看工作区，看到的可能是旧的。'],
    [{ kind: 'ended', reason: 'denied' }, '没有权限看工作区，看到的可能是旧的。'],
    [
      { kind: 'refused', outcome: 'protocol-rejected' },
      '这一页与服务的版本对不上，更新之后再试，看到的可能是旧的。',
    ],
  ])(
    'is not opened again by itself after %j: it says why, and the read that is asked for too',
    async (end, why) => {
      const w = setup()
      await w.push({ frame: FRAME })
      await w.push({ end })
      expect(w.said).toEqual(['read again', { behind: why }, 'read again'])
      expect(w.timers).toEqual([])
      w.comeBack()
      await w.elapse()
      expect(w.openings).toHaveLength(2)
      await w.push({ frame: FRAME })
      expect(w.said.slice(3)).toEqual(['read again', { behind: null }, 'read again'])
    },
  )

  it('says to read again when the person comes back, once for one return, and connects at once', async () => {
    const w = setup()
    await w.push({ frame: FRAME })
    w.comeBack()
    w.comeBack()
    expect(w.timers).toHaveLength(1)
    await w.elapse()
    expect(w.said).toEqual(['read again', 'read again'])
    expect(w.openings).toHaveLength(1)
    await w.push({ broken: true })
    w.comeBack()
    expect(w.timers.map(timer => timer.delayMs)).toEqual([200, 50])
    w.timers.pop()!.run()
    expect([w.openings.length, w.timers.length]).toEqual([2, 0])
  })

  it('says nothing more after it was stopped', async () => {
    const w = setup()
    w.stop()
    expect(w.openings[0]!.signal.aborted).toBe(true)
    await w.push({ frame: FRAME })
    await w.push({ broken: true })
    w.comeBack()
    expect([w.said, w.timers]).toEqual([[], []])
  })

  it('hears of a return from the page being seen and from the window getting the focus', async () => {
    const said: unknown[] = []
    const client = {
      observe: { 'observe-files': () => ({ next: () => new Promise(() => {}) }) },
    } as unknown as FileWatchClient
    const stop = watchFiles(client, AT, { heard: () => said.push('read again'), behind: () => {} })
    const returned = async () => {
      await new Promise(resolve => setTimeout(resolve, 80))
      return said.splice(0)
    }
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(await returned()).toEqual(['read again'])
    stop()
    window.dispatchEvent(new Event('focus'))
    expect(await returned()).toEqual([])
  })
})

describe('the notice above what may be old', () => {
  afterEach(cleanup)

  it('is there only while nothing can be heard, and says why', () => {
    const { rerender } = render(<StaleNotice why={STALE} />)
    expect(screen.getByRole('status').textContent).toBe(STALE)
    rerender(<StaleNotice why={null} />)
    expect(screen.queryByRole('status')).toBeNull()
  })
})
