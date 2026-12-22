import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ToolCallId, FixedToolRequest } from '@omne-harness/tool-contract'
import type { ToolExecutionScope } from '@omne-harness/tool-contract/provider'

/** One call of a release tool as its row sees it. */
export type ReleaseCall = Readonly<{
  principal: unknown
  tenant: TenantId
  call: ToolCallId
  request: FixedToolRequest
}>

/** What the domain of one release tool does beside its calls. The tool rows ask by the name of the tool and know no domain. */
export type ToolCompanion = Readonly<{
  tool: string
  /**
   * What a call is told before anybody is asked to allow it; null when there is something to ask. It answers for that
   * call alone, and the others of its batch go on.
   */
  answerBefore?(
    ctx: Context,
    input: Readonly<{
      tenant: TenantId
      command: string | null
      params: Readonly<Record<string, unknown>>
    }>,
  ): Promise<string | null>
  /** Lends the readers of a release what they read, for as long as `signal` lives. */
  lendToRelease?(
    ctx: Context,
    input: Readonly<{ tenant: TenantId; signal: AbortSignal }>,
  ): () => void
  attachToCall?(ctx: Context, call: ReleaseCall, scope: ToolExecutionScope): ToolExecutionScope
}>
