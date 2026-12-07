import { describe, expect, it } from 'vitest'
import { givenUpOver, type Connectivity } from '../src/page/connectivity.ts'

function store<T>(value: T) {
  const listeners = new Set<(value: T) => void>()
  return {
    current: () => value,
    set(next: T) {
      value = next
      for (const listener of listeners) listener(next)
    },
    subscribe(listener: (value: T) => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

describe('the connectivity the shell reads, with the desktop app saying it has given up', () => {
  it('is given up while the app says so, whatever the page saw; back to what the page sees once the app tries again', () => {
    const page = store<Connectivity>('disconnected')
    const held = store(false)
    const seen: Connectivity[] = []
    const source = givenUpOver(page, { current: held.current, subscribe: held.subscribe })
    const stop = source.subscribe(state => void seen.push(state))
    expect(source.current()).toBe('disconnected')
    held.set(true)
    page.set('disconnected')
    expect(source.current()).toBe('given-up')
    held.set(false)
    page.set('connected')
    stop()
    held.set(true)
    expect(seen).toEqual(['given-up', 'disconnected', 'connected'])
  })

  it('outside the desktop app is the page own connectivity', () => {
    const page = store<Connectivity>('connected')
    expect(givenUpOver(page, undefined)).toBe(page)
  })
})
