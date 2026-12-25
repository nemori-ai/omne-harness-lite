import type { Context } from '@deepseek-ai/cordis'
import {
  checkToolsReplyBudget,
  compileToolResultDisclosure,
  installToolResultDisclosure,
} from './model/tool-result-disclosure.ts'
import { checkReplyLimits } from './reply-limits.ts'
import { checkSuspensionCommandBound } from './rows/tool-runtime/suspension-bound.ts'
import type { PluginRow } from './types.ts'

/** What the rows of the domains ask of each other's configuration. Throws the configuration error; answers what the root is given once it is there. */
export function checkRelease(rows: readonly PluginRow[]): (root: Context) => void {
  const disclosure = compileToolResultDisclosure(rows)
  checkToolsReplyBudget(rows)
  checkSuspensionCommandBound(rows)
  checkReplyLimits(rows)
  return root => installToolResultDisclosure(root, disclosure)
}
