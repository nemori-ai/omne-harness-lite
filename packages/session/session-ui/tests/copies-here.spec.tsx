// @vitest-environment happy-dom
import { act, cleanup, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CopiesTold } from '../src/cordis.ts'
import type { Unlanded } from '../src/model/copies-here.ts'
import { attachedHere } from './fixtures/attached-world.ts'
import { chips, docs, line, shop, world } from './fixtures/attached-line-world.tsx'
import { providerOf, TAKEN } from './fixtures/shell.tsx'

beforeEach(() => {
  Object.assign(Element.prototype, {
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function teller() {
  const left = new Map<string, Unlanded>()
  const listeners = new Set<() => void>()
  const told: CopiesTold = {
    unlanded: (_tenant, { instance }) => left.get(instance),
    subscribe: (_tenant, _workspace, listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
  const tell = (instance: string, count: number | Unlanded) =>
    act(() => {
      left.set(instance, typeof count === 'number' ? { kind: 'read', count, isOld: false } : count)
      for (const listener of listeners) listener()
    })
  return { told, tell, listeners }
}

it('a copy is called one, with how many of its files are not in the source yet, as that changes', async () => {
  const { told, tell, listeners } = teller()
  const { root } = await world(attachedHere([shop, docs]))
  expect(chips()).toEqual(['shop', 'docs'])
  await act(async () => void providerOf(root, TAKEN.copies).attach(told))
  const { instance } = shop.at!
  tell(instance, 3)
  expect(chips()).toEqual(['shop 的副本 还有 3 个文件没合', 'docs'])
  const chip = within(line()).getByRole('button', { name: /^shop 的副本/u })
  expect(chip.title).toContain('收口时照样合')
  tell(instance, 0)
  expect(chips()).toEqual(['shop 的副本', 'docs'])
  tell(instance, { kind: 'read', count: 3, isOld: true })
  expect(chips()).toEqual(['shop 的副本 现在读不出还有几个文件没合，上一次是 3 个', 'docs'])
  tell(instance, { kind: 'unreadable' })
  expect(chips()).toEqual(['shop 的副本 现在读不出还有几个文件没合', 'docs'])
  tell(instance, { kind: 'unread' })
  expect(chips()).toEqual(['shop 的副本', 'docs'])
  cleanup()
  expect(listeners.size).toBe(0)
})

it('the line is measured again once the count of a copy changes, so that what no longer fits goes behind a press', async () => {
  const wide = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
  wide.mockImplementation(function widthOf(this: HTMLElement) {
    return this.textContent.length * 10
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200)
  const { told, tell } = teller()
  const { root } = await world(attachedHere([shop, docs]))
  await act(async () => void providerOf(root, TAKEN.copies).attach(told))
  const { instance } = shop.at!
  tell(instance, 0)
  expect(chips()).toEqual(['shop 的副本', 'docs'])
  tell(instance, 3)
  expect(chips()).toEqual(['shop 的副本 还有 3 个文件没合', '另外 1 个'])
})
