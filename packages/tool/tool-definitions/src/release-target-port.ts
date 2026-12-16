import type {
  ToolExecutionContext,
  ToolExecutionScope,
  ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { contextPort } from './context-port.ts'

const port = contextPort<Readonly<{ key: string }>>()

/** The release target the action of this call was released for, when its release read one. */
export function releaseTargetOf(
  context: ToolExecutionContext | ToolSegmentContext,
): string | undefined {
  return port.of(context)?.key
}

export function attachReleaseTarget(scope: ToolExecutionScope, key: string): ToolExecutionScope {
  return port.attach(scope, { key })
}
