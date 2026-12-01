import type { Access, Waiting } from '@omne-harness/agent-contract'
import { askModel, askTool } from '../contact.ts'
import type { LoopPorts } from './coordinator.ts'

function holderOf<P>(
  ports: Pick<LoopPorts<P>, 'models' | 'tools'>,
  access: Access<P>,
  wait: Waiting,
): (() => Promise<boolean>) | null {
  if (wait.kind !== 'producer') return null
  const pending = wait.pending
  if (pending.kind === 'model')
    return async () => {
      const asked = await askModel(ports, access, pending)
      return 'ok' in asked && asked.ok.kind === 'holding'
    }
  if (pending.association !== 'associated') return null
  return async () => {
    const asked = await askTool(ports, access, pending)
    return 'ok' in asked && asked.ok === 'holding'
  }
}

export async function producersHolding<P>(
  ports: Pick<LoopPorts<P>, 'models' | 'tools'>,
  access: Access<P>,
  waits: readonly Waiting[],
): Promise<boolean | null> {
  const holders = waits.map(wait => holderOf(ports, access, wait))
  if (holders.length === 0) return null
  for (const holder of holders) if (holder === null) return null
  for (const holder of holders) if (holder !== null && !(await holder())) return false
  return true
}
