import { browserCompanion } from './browser/tool-bindings.ts'
import { computerCompanion } from './computer/tool-companion.ts'
import type { ToolCompanion } from './tool-bindings/companion.ts'

/** The domains of this distribution that do something beside the calls of their tool. */
const COMPANIONS: readonly ToolCompanion[] = [browserCompanion, computerCompanion]

export const companionOf = (tool: string): ToolCompanion | undefined =>
  COMPANIONS.find(companion => companion.tool === tool)
