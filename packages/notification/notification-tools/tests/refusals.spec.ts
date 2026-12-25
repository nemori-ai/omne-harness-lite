import { describe, expect, it } from 'vitest'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { refusalOf, type Called, type Refusal } from '../src/refusals.ts'

const SEND: Called = { command: 'send', params: { id: 'p1', title: 'T', body: 'x'.repeat(9) } }
const SUBSCRIBE: Called = {
  command: 'subscribe',
  params: { source: 'x', type: 'y', scope: { kind: 'all' }, term: { kind: 'once' } },
}
const DONE: Called = { command: 'done', params: { source: 'x', event: 'e1' } }
const FAULT = 'This is a fault of the tool, not of your call. Nothing was done.'
const DENIED = 'Nothing in this call changes that: take another way, or tell the person.'
const POSTS_AWAY = `broke inside: the notification services do not take the source or the type posts of agents go under. ${FAULT}`

const TABLE: readonly (readonly [Refusal, Called, string])[] = [
  [
    'invalid-request',
    SEND,
    `broke inside: the notification services do not take a value this command let through. ${FAULT}`,
  ],
  [
    'invalid-request',
    SUBSCRIBE,
    'did not run: one thing to correct. source: there is no such source; Notifications sources lists them; you gave "x".',
  ],
  ['invalid-source-name', SEND, POSTS_AWAY],
  [
    'invalid-source-name',
    DONE,
    'did not run: one thing to correct. source: there is no such source; Notifications sources lists them; you gave "x".',
  ],
  [
    'incomplete-identity',
    DONE,
    'did not run: one thing to correct. event: a notification is named by its source and event, as Notifications inbox lists them; you gave "e1".',
  ],
  [
    'invalid-scope',
    SUBSCRIBE,
    'did not run: one thing to correct. scope: it is all, one subject, or a subject-prefix; you gave {"kind":"all"}.',
  ],
  [
    'invalid-term',
    SUBSCRIBE,
    'did not run: one thing to correct. term: it is standing, once, or until an instant in UTC with milliseconds; you gave {"kind":"once"}.',
  ],
  [
    'content-too-large',
    SEND,
    'did not run: one thing to correct. body: it takes fewer characters; put the rest where locator can point to; you gave 9 characters.',
  ],
  [
    'not-permitted',
    SEND,
    `did not run: this session may not do that with notifications. ${DENIED}`,
  ],
  [
    'conflict',
    SEND,
    'did not run: one thing to correct. id: a post with other content has it already; give this one an id of its own; you gave "p1".',
  ],
  ['unknown-event-type', SEND, POSTS_AWAY],
  ['standing-type', SEND, POSTS_AWAY],
  ['invalid-subject', SEND, POSTS_AWAY],
  ['undeclared-attribute', SEND, POSTS_AWAY],
  ['naming-not-allowed', SEND, POSTS_AWAY],
  [
    'recipient-not-admissible',
    SEND,
    'did not run: the owner cannot be named for this post. Sending it again will not help.',
  ],
  [
    'not-found',
    DONE,
    'did not run: one thing to correct. event: your inbox has no such notification; Notifications inbox lists them; you gave "e1".',
  ],
  [
    'scope-does-not-fit',
    SUBSCRIBE,
    'did not run: one thing to correct. scope: it does not fit the subject of this event type; Notifications sources says what subject it has; you gave {"kind":"all"}.',
  ],
  [
    'not-own-recipient',
    SUBSCRIBE,
    `did not run: you can change only your own subscriptions. ${DENIED}`,
  ],
  [
    'scope-closed',
    SUBSCRIBE,
    'did not run: what this scope is about has ended, so it takes no subscription. Sending it again will not help. Instead: its closing notice is in your inbox if you were subscribed.',
  ],
]

describe('a refusal of the notification services as the model reads it', () => {
  it.each(TABLE)('%s, of %j', (reason, called, text) => {
    expect(callFailureText('Notifications', refusalOf(called, reason))).toBe(
      `Notifications ${text}`,
    )
  })

  it('a body that is too long is told how long it is and how long it may be', () => {
    expect(callFailureText('Notifications send', refusalOf(SEND, 'too-large', 4))).toBe(
      'Notifications send did not run: one thing to correct. body: it takes at most 4 characters; put the rest where locator can point to; you gave 9 characters.',
    )
  })
})
