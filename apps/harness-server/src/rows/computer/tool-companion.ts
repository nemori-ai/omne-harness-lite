import { appDirectoryAt } from '@omne-harness/computer-host-local'
import { answerBefore, attachComputerCall, lendAppDirectory } from '@omne-harness/computer-tools'
import { answered } from '../tool-bindings/answered.ts'
import type { ToolCompanion } from '../tool-bindings/companion.ts'
import { personStandingOf } from '../tool-hitl/person-standing.ts'
import { desktopHolderOf } from './holder.ts'

export const computerCompanion: ToolCompanion = {
  tool: 'Computer',
  async answerBefore(ctx, { tenant, command, params }) {
    const holder = desktopHolderOf(ctx)
    return holder === undefined || command === null
      ? null
      : answerBefore(appDirectoryAt(holder), tenant, command, params)
  },
  lendToRelease(ctx, { signal }) {
    const holder = desktopHolderOf(ctx)
    if (holder !== undefined) lendAppDirectory(signal, appDirectoryAt(holder))
    return () => undefined
  },
  attachToCall: (ctx, call, scope) =>
    attachComputerCall(scope, {
      personAnswers: () => answered(() => personStandingOf(ctx, call), 'unavailable'),
    }),
}
