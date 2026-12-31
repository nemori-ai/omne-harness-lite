import type { Outcome } from '@omne-harness/operation-result'
import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { contextPort } from './context-port.ts'

export type SearchHit = Readonly<{
  title: string
  url: string
  publishedAt?: string
  excerpt: string
}>

export type FetchedPage = Readonly<{
  finalUrl: string
  mediaType: string
  markdown: string
  truncated: boolean
  /** The host of the service that opened the page, when the site did not give it to Web itself. */
  readBy?: string
}>

export type WebFailure =
  | Readonly<{ kind: 'unconfigured'; asset?: string; item?: string }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>
  /** This session may not use the key of the search. */
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'key-refused' }>
  /** The search settings cannot be used as they are; nothing was sent. */
  | Readonly<{ kind: 'misconfigured'; diagnostic: string }>
  /** The search settings are no longer those the search was released with; nothing was sent. */
  | Readonly<{ kind: 'changed' }>
  | Readonly<{ kind: 'quota-exhausted' }>
  | Readonly<{ kind: 'rate-limited' }>
  | Readonly<{ kind: 'upstream'; status: number }>
  | Readonly<{ kind: 'invalid-url' }>
  | Readonly<{ kind: 'redirect-limit' }>
  | Readonly<{ kind: 'bad-redirect'; to: string }>
  | Readonly<{ kind: 'timeout' }>
  | Readonly<{ kind: 'too-large' }>
  | Readonly<{ kind: 'not-text'; mediaType: string; why?: string }>
  | Readonly<{ kind: 'network'; diagnostic: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export interface WebAccess {
  search(
    input: Readonly<{ query: string; limit: number }>,
    signal: AbortSignal,
  ): Promise<Outcome<readonly SearchHit[], WebFailure>>
  fetch(
    input: Readonly<{ url: string }>,
    signal: AbortSignal,
  ): Promise<Outcome<FetchedPage, WebFailure>>
}

const port = contextPort<WebAccess>()
export function webAccessOf(context: ToolExecutionContext): WebAccess | undefined {
  return port.of(context)
}

export function attachWebAccess(scope: ToolExecutionScope, access: WebAccess): ToolExecutionScope {
  return port.attach(scope, access)
}
