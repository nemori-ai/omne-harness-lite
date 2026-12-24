import type { Context } from '@deepseek-ai/cordis'
import {
  BROWSER_BLOCK_KEY,
  BROWSER_BLOCK_SCHEMA_JSON,
  browserBlockValueOf,
  executionBrowserBindings,
  executionBrowserBlock,
  type BrowserBlockValue,
  type TabInfo,
} from '@omne-harness/browser-contract'
import {
  createSessionBlockPlugin,
  type SessionBlockPluginInput,
} from '@omne-harness/session-adapters/cordis'
import type { Adoption, SessionAccess, WorkSnapshot } from '@omne-harness/session-contract'
import { contentDigest } from '../agent-adoptions/definition-mappings.ts'
import type { SessionScopeBlock } from '../session-ad03/modes.ts'
import { hostBrowserOffer } from './browser.ts'

export const browserBlockProducer = Object.freeze({
  producer: '@omne-harness/harness-server/execution.browser',
})

export const browserLiveBlock = Object.freeze({
  key: BROWSER_BLOCK_KEY,
  producer: browserBlockProducer,
  declaration: executionBrowserBlock,
})

export const EXECUTION_BROWSER_BLOCK: Adoption = Object.freeze({
  owner: '@omne-harness/harness-server',
  name: 'execution.browser-block',
  revision: '2',
  digest: contentDigest(BROWSER_BLOCK_SCHEMA_JSON),
})
/** As sessions registered it before a tab could be locked. */
export const EXECUTION_BROWSER_BLOCK_BEFORE_LOCK: Adoption = Object.freeze({
  owner: EXECUTION_BROWSER_BLOCK.owner,
  name: EXECUTION_BROWSER_BLOCK.name,
  revision: '1',
  digest: 'sha256:c111ed3cbcc32274660d19b35378a223a973bfa798ae97f377c5c4b382671da9',
})

export { executionBrowserBindings, executionBrowserBlock }

type TabListAnswer =
  | Readonly<{ kind: 'done'; value: readonly TabInfo[] }>
  | Readonly<{ kind: 'rejected'; reason: string }>
  | Readonly<{ kind: 'unknown' }>

/** The value of the block for a session now; null when no browser can be read now, undefined while the host row is not loaded. */
export async function browserLiveValue(
  ctx: Context,
  access: SessionAccess<unknown>,
  work: Pick<WorkSnapshot, 'contextScopes'>,
): Promise<BrowserBlockValue | null | undefined> {
  const offer = hostBrowserOffer(ctx)
  if (offer === undefined) return undefined
  if (offer === 'none') return null
  const binding = work.contextScopes?.at(-1)
  if (binding === undefined || binding.ended !== null) return browserBlockValueOf([], offer.limit)
  const asked = await offer.seat.ask(access.tenant, {
    op: 'tabs',
    scope: binding.scope,
    input: { close: null },
  })
  if (asked.kind !== 'answered') return null
  const answer = asked.answer as TabListAnswer
  return answer.kind === 'done' ? browserBlockValueOf(answer.value, offer.limit) : null
}

type Coordinator = SessionBlockPluginInput<
  typeof BROWSER_BLOCK_KEY,
  BrowserBlockValue
>['coordinator']

/** The block the browser row supplies to the session scopes of a tenant. */
export function browserLiveScopeBlock(ctx: Context, coordinator: Coordinator): SessionScopeBlock {
  return {
    plugin: (tenant, principal) =>
      createSessionBlockPlugin({
        name: 'execution-browser-block',
        block: browserLiveBlock,
        tenant,
        principal,
        coordinator,
        value: (access, work) => browserLiveValue(ctx, access, work),
      }),
  }
}
