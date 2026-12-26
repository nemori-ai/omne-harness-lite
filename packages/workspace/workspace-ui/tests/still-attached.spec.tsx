// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { OpenNow } from '../src/model/open-file.ts'
import type { Attached, AttachedReader } from '../src/ports.ts'
import { standsIn, StillAttached } from '../src/view/still-attached.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { place, TENANT, tenant } from './fixtures/fake-files.ts'

afterEach(cleanup)

const attachedTo = (...places: readonly object[]): Attached =>
  ({ kind: 'attached', through: null, places }) as unknown as Attached
const { workspace, instance } = place()
const open = (path = 'src/cart.ts', isNamed = false): OpenNow => ({
  within: {
    at: { tenant, workspace, instance },
    name: 'shop',
    isNamed,
    from: { scope: TENANT, session: 'ses_a' },
  },
  path,
})
const another = place({ instance: 'wsi_2', name: 'api' })

describe('an open file and what the session has attached', () => {
  it.each<[string, Attached, OpenNow, ReturnType<typeof standsIn>]>([
    ['its workspace is attached', attachedTo(place(), another), open(), 'attached'],
    ['only another one is', attachedTo(another), open(), 'gone'],
    ['a directory over it is', attachedTo(place({ subdirectory: 'src' })), open(), 'attached'],
    ['a directory beside it is', attachedTo(place({ subdirectory: 'sr' })), open(), 'gone'],
    ['none is', { kind: 'none' }, open(), 'gone'],
    ['all were taken away', { kind: 'emptied' }, open(), 'gone'],
    ['it is not read yet', { kind: 'unread' }, open(), null],
    ['it cannot be read', { kind: 'unreadable', reason: 'x' }, open(), null],
  ])('%s', (_name, attached, now, stands) => {
    expect(standsIn(attached, now)).toBe(stands)
  })

  it('it says when its workspace is taken away and stops when it is back; with several it says which it is of', () => {
    stubAnimation()
    let current = attachedTo(place())
    const listeners = new Set<() => void>()
    const asked: unknown[] = []
    const reader: AttachedReader = {
      read: (scope, session) => (asked.push([scope, session]), current),
      subscribe: (_scope, _session, listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      choose: () => true,
    }
    const attached = { get: () => reader, subscribe: () => () => undefined }
    let now = open()
    const { container } = render(<StillAttached attached={attached} now={() => now} />)
    const become = (next: Attached) =>
      act(() => {
        current = next
        for (const listener of listeners) listener()
      })
    expect([container.textContent, asked.at(-1)]).toEqual(['', [TENANT, 'ses_a']])
    become(attachedTo(place(), another))
    expect(container.textContent).toBe('在「shop」里')
    become(attachedTo(another))
    expect(container.querySelector('[role=status]')?.textContent).toBe(
      '这个工作区已经拿掉：「shop」不再挂在这个会话上。开着的文件和没存的字都还在。',
    )
    now = open('src/cart.ts', true)
    become(attachedTo(place(), another))
    expect(container.textContent).toBe('')
  })
})
