import { releaseLoopCallSources } from '../../entry/named-calls.ts'
import { systemExtensionsOf } from '../system-extensions/index.ts'
import { enabledExtensionsOf } from './enabled-extensions.ts'
import { createAgentHostRow } from './index.ts'

export const agentHostRow = createAgentHostRow({
  ...releaseLoopCallSources,
  enabledExtensionsOf,
  systemExtensionsOf,
})
