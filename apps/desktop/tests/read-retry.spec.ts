import { afterEach, describe, expect, it, vi } from 'vitest'
import { readRetry, readRetryDelayMs, readRetryPolicy } from '../src/shared/read-retry.ts'

describe('页面对读不到的再问策略', () => {
  it('failures 1 到 7 各给一个不超过表里对应间隔的非负毫秒数', () => {
    const table = [250, 500, 1_000, 2_000, 4_000, 4_000, 4_000]
    table.forEach((interval, index) => {
      for (let run = 0; run < 20; run += 1) {
        const delay = readRetryDelayMs(index + 1, 0)
        expect(delay).not.toBeNull()
        expect(delay!).toBeGreaterThanOrEqual(0)
        expect(delay!).toBeLessThanOrEqual(interval)
      }
    })
  })

  it('failures 8 给 null：次数用完', () => {
    expect(readRetryDelayMs(8, 0)).toBeNull()
  })

  it('已过 30 秒给 null：时间用完', () => {
    expect(readRetryDelayMs(1, 30_001)).toBeNull()
    expect(readRetryPolicy.maxElapsedMs).toBe(30_000)
  })
})

describe('转发层再问之前的等待', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const settled = async (wait: Promise<void>): Promise<boolean> => {
    let done = false
    void wait.then(() => (done = true))
    await Promise.resolve()
    await Promise.resolve()
    return done
  }

  it('等满给的毫秒数才结束', async () => {
    vi.useFakeTimers()
    const wait = readRetry.wait(500, undefined)
    await vi.advanceTimersByTimeAsync(499)
    expect(await settled(wait)).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled(wait)).toBe(true)
  })

  it('中止时立刻结束，不留计时器，也不留监听', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const removed = vi.spyOn(controller.signal, 'removeEventListener')
    const wait = readRetry.wait(4_000, controller.signal)
    controller.abort()
    expect(await settled(wait)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function))
  })

  it('等满之后撤掉对中止的监听', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const removed = vi.spyOn(controller.signal, 'removeEventListener')
    const wait = readRetry.wait(250, controller.signal)
    await vi.advanceTimersByTimeAsync(250)
    expect(await settled(wait)).toBe(true)
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function))
  })

  it('已经中止的不起计时器，立刻结束', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    controller.abort()
    const wait = readRetry.wait(4_000, controller.signal)
    expect(vi.getTimerCount()).toBe(0)
    expect(await settled(wait)).toBe(true)
  })
})
