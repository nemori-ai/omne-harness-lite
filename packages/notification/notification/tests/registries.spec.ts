import { describe, expect, it } from 'vitest'
import {
  createChannelRegistry,
  createSourceRegistry,
  NotificationRegistrationError,
} from '@omne-harness/notification'
import { fakeChannel } from '@omne-harness/notification/testing'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { declaration, declared, source } from './world.ts'

const ANY_TENANT = tenantIdSchema.parse('tenant-1')

describe('the source registry', () => {
  it('registers, looks up, lists and undoes a registration', () => {
    const changes: number[] = []
    const registry = createSourceRegistry(() => changes.push(1))
    expect(registry.lookup(source, ANY_TENANT)).toEqual({ kind: 'absent' })
    const undo = registry.register(declaration())
    expect(registry.lookup(source, ANY_TENANT)).toEqual({
      kind: 'registered',
      declaration: declaration(),
    })
    expect(registry.list(ANY_TENANT)).toHaveLength(1)
    undo()
    undo()
    expect(registry.lookup(source, ANY_TENANT)).toEqual({ kind: 'absent' })
    expect(changes).toHaveLength(2)
  })

  it('two declarations of one name are both there and the name answers unreadable; withdrawing one, the other stands', () => {
    const registry = createSourceRegistry()
    const first = declaration()
    const undoFirst = registry.register(first)
    const second = declaration(declared({ label: 'Other' }))
    registry.register(second)
    expect(registry.lookup(source, ANY_TENANT)).toEqual({ kind: 'unreadable' })
    expect(registry.list(ANY_TENANT)).toEqual([])
    undoFirst()
    expect(registry.lookup(source, ANY_TENANT)).toEqual({ kind: 'registered', declaration: second })
  })

  it('does not let the undo of a replaced registration remove its successor', () => {
    const registry = createSourceRegistry()
    const undoFirst = registry.register(declaration())
    undoFirst()
    registry.register(declaration())
    undoFirst()
    expect(registry.lookup(source, ANY_TENANT).kind).toBe('registered')
  })

  it.each([
    ['an invalid source name', { ...declaration(), name: 'Demo' as never }],
    ['a repeated event type', declaration(declared(), declared())],
    ['an invalid event type name', declaration(declared({ name: 'Bad Name' as never }))],
  ])('refuses %s', (_case, bad) => {
    expect(() => createSourceRegistry().register(bad)).toThrow(NotificationRegistrationError)
  })
})

describe('a registration that fails says what is wrong', () => {
  const failure = (run: () => unknown): Error => {
    try {
      run()
    } catch (error) {
      return error as Error
    }
    throw new Error('expected the registration to fail')
  }

  it('for a source: its name, a repeated or invalid event type', () => {
    const registry = createSourceRegistry()
    const badName = failure(() =>
      registry.register({ ...declaration(), name: 'Bad Name' as never }),
    )
    expect([badName.name, badName.message]).toEqual([
      'NotificationRegistrationError',
      'invalid source name: Bad Name',
    ])
    const twice = failure(() => registry.register(declaration(declared(), declared())))
    expect(twice.message).toBe('invalid or repeated event type in demo.things: changed')
    const badType = failure(() =>
      registry.register(declaration(declared({ name: 'Bad Type' as never }))),
    )
    expect(badType.message).toBe('invalid or repeated event type in demo.things: Bad Type')
  })

  it('for a channel: its name', () => {
    const registry = createChannelRegistry()
    const mail = fakeChannel('mail')
    const badName = failure(() => registry.register({ ...mail, name: 'Bad Name' as never }))
    expect([badName.name, badName.message]).toEqual([
      'NotificationRegistrationError',
      'invalid channel name: Bad Name',
    ])
  })
})
