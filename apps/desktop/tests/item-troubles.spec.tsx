// @vitest-environment happy-dom
import { render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ITEM_FAILED_TEXT, Item, telling } from '../src/page/shell/item.tsx'

const Boom = (): never => {
  throw new Error('the plugin drew nothing')
}

it('a block that throws while it is drawn tells someone, not only the screen', () => {
  const told = vi.fn()
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const drawn = render(<Item render={() => <Boom />} told={told} />)
  expect(drawn.getByText(ITEM_FAILED_TEXT)).toBeDefined()
  expect(told).toHaveBeenCalledTimes(1)
  expect((told.mock.calls[0]?.[0] as Error | undefined)?.message).toBe('the plugin drew nothing')
  drawn.unmount()
  quiet.mockRestore()
})

it('a block that draws without trouble tells nobody', () => {
  const told = vi.fn()
  const drawn = render(<Item render={() => <p>fine</p>} told={told} />)
  expect(drawn.getByText('fine')).toBeDefined()
  expect(told).not.toHaveBeenCalled()
  drawn.unmount()
})

it('what an event handler throws is told, and the press ends quietly', () => {
  const told = vi.fn()
  const press = telling(told, () => {
    throw new Error('the button did nothing')
  })
  expect(() => press()).not.toThrow()
  expect((told.mock.calls[0]?.[0] as Error | undefined)?.message).toBe('the button did nothing')
})

it('an event handler that waits is told when it fails later', async () => {
  const told = vi.fn()
  const press = telling(told, async () => {
    throw new Error('late')
  })
  press()
  await new Promise(done => setTimeout(done, 0))
  expect((told.mock.calls[0]?.[0] as Error | undefined)?.message).toBe('late')
})

it('a handler that works tells nobody', () => {
  const told = vi.fn()
  telling(told, () => 'fine')()
  expect(told).not.toHaveBeenCalled()
})
