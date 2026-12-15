import type { PageEvent } from '@omne-harness/execution-environment-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  HOST_DATA_SWITCH,
  HOST_LIMITS,
  clip,
  readHostMessage,
  readHostRequest,
  readPageEvent,
  type HostCommand,
  type HostMessage,
  type HostRequest,
} from '../src/host-protocol.ts'

const within = (limit: number) => fc.string({ maxLength: limit })
const ask = fc.nat()

const command: fc.Arbitrary<HostCommand> = fc.oneof(
  within(HOST_LIMITS.identity).map(identity => ({ do: 'open' as const, identity })),
  within(HOST_LIMITS.target).map(target => ({ do: 'close' as const, target })),
  within(HOST_LIMITS.identity).map(identity => ({ do: 'forget' as const, identity })),
  fc.constant({ do: 'seat' as const }),
)

const pageEvent: fc.Arbitrary<PageEvent> = fc.oneof(
  within(HOST_LIMITS.url).map(url => ({ kind: 'navigated' as const, url })),
  within(HOST_LIMITS.url).map(url => ({ kind: 'window-refused' as const, url })),
  within(HOST_LIMITS.url).map(url => ({ kind: 'download-refused' as const, url })),
  within(HOST_LIMITS.message).map(message => ({ kind: 'dialog-closed' as const, message })),
  within(HOST_LIMITS.permission).map(permission => ({
    kind: 'permission-refused' as const,
    permission,
  })),
  fc.constant({ kind: 'copy-refused' as const }),
  fc.constant({ kind: 'chooser-refused' as const }),
)

const message: fc.Arbitrary<HostMessage> = fc.oneof(
  fc.record({
    ask,
    refused: fc.constantFrom('not-ready' as const, 'exiting' as const, 'failed' as const),
  }),
  fc.record({
    ask,
    reply: fc.oneof(
      within(HOST_LIMITS.target).map(target => ({ to: 'open' as const, target })),
      fc.constant({ to: 'close' as const }),
      fc.constant({ to: 'forget' as const }),
      fc.record({
        to: fc.constant('seat' as const),
        visible: fc.nat(),
        unmuted: fc.nat(),
      }),
    ),
  }),
  fc.nat().map(protocol => ({ event: 'ready' as const, protocol })),
  fc.constantFrom('became-active' as const, 'window-shown' as const).map(which => ({
    event: 'trip' as const,
    which,
  })),
  fc.record({
    event: fc.constant('page' as const),
    target: within(HOST_LIMITS.target),
    happened: pageEvent,
  }),
)

const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

describe('the messages between a backend and its host program', () => {
  it('reads back every request it can send', () => {
    fc.assert(
      fc.property(fc.record({ ask, command }), (request: HostRequest) => {
        expect(readHostRequest(wire(request))).toEqual(request)
      }),
    )
  })

  it('reads back every answer and event the host can send', () => {
    fc.assert(
      fc.property(message, sent => {
        expect(readHostMessage(wire(sent))).toEqual(sent)
      }),
    )
  })

  it.each([
    ['no command', { ask: 1 }],
    ['a negative ask', { ask: -1, command: { do: 'seat' } }],
    ['a fractional ask', { ask: 1.5, command: { do: 'seat' } }],
    ['an unknown command', { ask: 1, command: { do: 'navigate', url: 'http://a.test' } }],
    ['an unknown command with a target', { ask: 1, command: { do: 'navigate', target: 't' } }],
    ['an open without an identity', { ask: 1, command: { do: 'open' } }],
    ['a close without a target', { ask: 1, command: { do: 'close' } }],
    [
      'an identity past its limit',
      { ask: 1, command: { do: 'open', identity: 'i'.repeat(HOST_LIMITS.identity + 1) } },
    ],
    [
      'a target past its limit',
      { ask: 1, command: { do: 'close', target: 't'.repeat(HOST_LIMITS.target + 1) } },
    ],
    ['an array', [1, { do: 'seat' }]],
    ['a string', 'seat'],
    ['null', null],
  ])('refuses a request with %s', (_name, value) => {
    expect(readHostRequest(value)).toBeUndefined()
  })

  it.each([
    ['an unknown event', { event: 'crashed' }],
    ['a ready without a protocol', { event: 'ready' }],
    ['a trip the host cannot report', { event: 'trip', which: 'pasteboard-changed' }],
    [
      'a page event of an unknown kind',
      { event: 'page', target: 't', happened: { kind: 'printed' } },
    ],
    [
      'a page event without its field',
      { event: 'page', target: 't', happened: { kind: 'navigated' } },
    ],
    [
      'a url past its limit',
      {
        event: 'page',
        target: 't',
        happened: { kind: 'navigated', url: 'u'.repeat(HOST_LIMITS.url + 1) },
      },
    ],
    ['an unknown refusal', { ask: 1, refused: 'busy' }],
    ['a reply to an unknown command', { ask: 1, reply: { to: 'navigate' } }],
    ['a reply whose command only reads like one', { ask: 1, reply: { to: ['close'] } }],
    ['an open reply without a target', { ask: 1, reply: { to: 'open' } }],
    [
      'a seat reply with a negative count',
      { ask: 1, reply: { to: 'seat', visible: -1, unmuted: 0 } },
    ],
    ['an answer without an ask', { reply: { to: 'close' } }],
    ['a seat reply without the unmuted count', { ask: 1, reply: { to: 'seat', visible: 0 } }],
    ['a page event without a target', { event: 'page', happened: { kind: 'copy-refused' } }],
    [
      'a page-shaped unknown event',
      { event: 'crashed', target: 't', happened: { kind: 'copy-refused' } },
    ],
    ['null', null],
    ['a string', 'ready'],
    ['nothing', undefined],
  ])('refuses a message with %s', (_name, value) => {
    expect(readHostMessage(value)).toBeUndefined()
  })

  it.each([
    [{ kind: 'navigated', url: 'http://a.test/' }],
    [{ kind: 'window-refused', url: 'http://a.test/popup' }],
    [{ kind: 'download-refused', url: 'http://a.test/file' }],
    [{ kind: 'dialog-closed', message: 'sure?' }],
    [{ kind: 'permission-refused', permission: 'geolocation' }],
    [{ kind: 'copy-refused' }],
    [{ kind: 'chooser-refused' }],
  ])('reads back a page event of each kind: %o', happened => {
    expect(readPageEvent(wire(happened))).toEqual(happened)
  })

  it('does not take a page event kind from the prototype chain, nor one that only reads like a kind', () => {
    expect(readPageEvent({ kind: 'toString' })).toBeUndefined()
    expect(readPageEvent({ kind: ['copy-refused'] })).toBeUndefined()
    expect(readPageEvent(null)).toBeUndefined()
  })

  it('takes a text exactly at its limit and refuses one a character past it', () => {
    const at = 'i'.repeat(HOST_LIMITS.identity)
    expect(readHostRequest({ ask: 1, command: { do: 'open', identity: at } })).toEqual({
      ask: 1,
      command: { do: 'open', identity: at },
    })
    expect(readHostRequest({ ask: 1, command: { do: 'open', identity: `${at}i` } })).toBeUndefined()
  })

  it('names its data directory with a switch a command line can carry', () => {
    expect(HOST_DATA_SWITCH).toMatch(/^[a-z][a-z-]*[a-z]$/)
  })

  it('cuts a page text to what a message may carry and leaves a short one whole', () => {
    expect(clip('a'.repeat(10), 4)).toBe('aaaa')
    expect(clip('abc', 4)).toBe('abc')
  })
})
