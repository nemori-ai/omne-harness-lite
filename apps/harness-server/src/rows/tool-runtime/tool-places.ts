import type { Context } from '@deepseek-ai/cordis'
import { succeed } from '@omne-harness/operation-result'
import type { ToolPlaces } from '../../entry/tool-layers.ts'
import { sandboxStandingOf } from '../execution-sandbox/standing.ts'

/** Where the starts of each tool may land here. */
export const toolPlacesOf =
  (ctx: Context): ToolPlaces =>
  async () => {
    const standing = await sandboxStandingOf(ctx)
    return succeed({ sandbox: standing.kind === 'holds', permission: 'computed' })
  }
