import type { ContentBlock } from '@omne-harness/content-block'
import { fail } from '@omne-harness/operation-result'
import type {
  Access,
  ToolDelivery,
  ToolFileTouches,
  ToolInvocationRef,
  ToolResultVersion,
} from '@omne-harness/tool-contract'

/** Answers false when it could not be told now: the result is then not saved, and is delivered again. */
export type TellFilesTouched<P> = (
  input: Access<P> &
    Readonly<{
      reference: ToolInvocationRef
      result: ToolResultVersion
      touches: ToolFileTouches
    }>,
) => Promise<boolean>

export const NOT_TOLD = fail({ kind: 'unavailable' as const, dependency: 'files-touched' })

export async function toldOfFiles<P, B extends ContentBlock>(
  tell: TellFilesTouched<P> | undefined,
  { access, delivery }: Readonly<{ access: Access<P>; delivery: ToolDelivery<B> }>,
): Promise<boolean> {
  if (tell === undefined || delivery.kind !== 'result') return true
  const { fileTouches: touches } = delivery.value
  if (touches === undefined) return true
  const { reference, result } = delivery.key
  const { principal, tenant } = access
  return tell({ principal, tenant, reference, result, touches }).catch(() => false)
}
