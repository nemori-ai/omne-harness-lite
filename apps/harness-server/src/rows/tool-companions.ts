import type { Context } from '@deepseek-ai/cordis'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import { browserCompanion } from './browser/tool-bindings.ts'
import { computerCompanion } from './computer/tool-companion.ts'
import type { ToolCompanion } from './tool-bindings/companion.ts'

/** The domains of this distribution that do something beside the calls of their tool. */
const COMPANIONS: readonly ToolCompanion[] = [browserCompanion, computerCompanion]

export const companionOf = (tool: string): ToolCompanion | undefined =>
  COMPANIONS.find(companion => companion.tool === tool)

export type DomainAnswers = (
  input: Readonly<{
    tenant: TenantId
    tool: string
    command: string | null
    params: JsonValue
  }>,
) => Promise<string | null>
/** What the domain of a tool answers itself before anybody is asked to allow a call, whoever makes it. */
export const domainAnswersOf =
  (ctx: Context): DomainAnswers =>
  async ({ tenant, tool, command, params }) => {
    const domain = companionOf(tool)
    if (domain?.answerBefore === undefined) return null
    const plain = JSON.parse(writeJsonText(params)) as Readonly<Record<string, unknown>>
    return domain.answerBefore(ctx, { tenant, command, params: plain })
  }
