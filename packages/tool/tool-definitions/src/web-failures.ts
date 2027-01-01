import { given, type CallFailure } from '@omne-harness/tool-contract/provider'
import { oneProblem } from './argument-check.ts'
import type { WebFailure } from './web-port.ts'
import type { WebArguments } from './web-protocol.ts'

type Asked = Exclude<WebArguments, { kind: 'help' }>

const SETTINGS = 'ask the person to correct the search settings'
const AGAIN: Readonly<Record<Asked['kind'], string>> = {
  search: 'A search changes nothing, so the same call may be sent again; it may be charged again.',
  fetch: 'Reading a page changes nothing, so the same call may be sent again.',
}
const PASSES = new Set([408, 425, 429])

const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})
const needs = (why: string, first: string): CallFailure => ({ kind: 'needs', why, first })

/** What a search or a read of a page that gave nothing tells the model. */
export function webFailure(failure: WebFailure, asked: Asked): CallFailure {
  const [from, check] =
    asked.kind === 'fetch' ? ['the page', '; check the address'] : ['the search provider', '']
  const reported = (what: string): CallFailure => ({
    kind: 'reported',
    text: `Web ${asked.kind}: ${what}. ${AGAIN[asked.kind]}`,
  })
  switch (failure.kind) {
    case 'unconfigured': {
      const asset = failure.asset ?? 'Exa'
      return needs(
        `searching needs a key, and the settings of ${asset} have none`,
        `ask the person to set ${failure.item ?? 'apiKey'} in the settings of ${asset}; Web fetch works without it`,
      )
    }
    case 'denied':
      return { kind: 'denied', why: 'this session may not use the search key', change: null }
    case 'key-refused':
      return {
        kind: 'denied',
        why: 'the search provider did not accept the key set for it',
        change:
          'Ask the person to correct the key in the search settings; until then only Web fetch works',
      }
    case 'misconfigured':
      return closed(`the search settings cannot be used: ${failure.diagnostic}`, SETTINGS)
    case 'changed':
      return {
        kind: 'busy',
        why: 'the search settings changed after this search was allowed',
        again: 'now',
      }
    case 'quota-exhausted':
      return needs(
        'the search provider has no credits left for this key',
        'ask the person to add credits, or to set another key; Web fetch works without them',
      )
    case 'rate-limited':
      return {
        kind: 'busy',
        why: 'the search provider limits how often it is asked',
        again: 'later',
      }
    case 'upstream':
      return {
        kind: 'refused',
        by: 'the remote server',
        words: `HTTP ${String(failure.status)}`,
        next:
          failure.status >= 500 || PASSES.has(failure.status)
            ? 'That may pass: the same call may be sent again in a minute'
            : 'The same call will get the same answer: check the address, or use another source',
      }
    case 'invalid-url': {
      const takes = 'it takes an absolute http or https address without a user name or password'
      const got = asked.kind === 'fetch' ? given(asked.url) : null
      return { kind: 'invalid', problems: oneProblem('url', got, takes) }
    }
    case 'bad-redirect':
      return closed(
        `the page sent the reader on to ${given(failure.to)}, which is no http or https page; the url you gave is well formed`,
        'use another source',
      )
    case 'redirect-limit':
      return closed('the page sent the reader on more often than is followed', 'use another source')
    case 'too-large':
      return closed(
        'the search or its answer is larger than is taken',
        'send a shorter query, or a smaller limit',
      )
    case 'not-text':
      return closed(
        `the page is ${failure.mediaType}, not text${failure.why === undefined ? '' : `: ${failure.why}`}`,
        'look for the same content as a page; with Shell among your tools, download it, and with Files among your tools, open then shows a picture, a recording, a PDF, an Office file or a video',
      )
    case 'timeout':
      return reported(`${from} did not answer within the time limit`)
    case 'network':
      return reported(`${from} could not be reached (${failure.diagnostic})${check}`)
    case 'unknown':
      return reported(`${failure.diagnostic}; whether it was answered is not known`)
    case 'unavailable':
      return { kind: 'fault', what: failure.diagnostic, effect: 'none' }
    default: {
      const exhaustive: never = failure
      return exhaustive
    }
  }
}
