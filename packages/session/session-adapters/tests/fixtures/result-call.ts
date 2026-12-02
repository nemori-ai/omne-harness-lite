import { scene, operation, evidence, type SceneQualification } from './common-journal.ts'
import { issue } from './loop-writes.ts'
import { toolCall } from './tool-call.ts'

export async function resultCall(
  name: string,
  qualification: SceneQualification = { agent: true, session: true },
) {
  const s = await scene(name, undefined, qualification),
    tool = toolCall(s.access.tenant, name)
  await issue(s, 'original-pending', [tool.pending])
  const request = {
    ...s.access,
    execution: s.execution,
    operation: operation('result-custody'),
    consumption: tool.pending.consumption,
    result: tool.placeholder,
    release: { kind: 'pending' as const },
    transfer: {
      kind: 'custody' as const,
      consumption: tool.pending.consumption,
      result: tool.placeholder,
      retained: evidence('custody'),
    },
  }
  return { ...s, tool, request }
}
