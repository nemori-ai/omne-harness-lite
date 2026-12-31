import { describe, it } from 'vitest'
import { originRef } from '@omne-harness/execution-environment-contract'
import {
  environmentProviderConformance,
  runConformanceCase,
} from '@omne-harness/execution-environment-contract/testing'
import { sandboxWorld, scopeRef, tenant } from './world.ts'

const binding = {
  kind: 'stateless_sandbox',
  scope: scopeRef('suite'),
  origin: originRef('suite'),
} as const

describe(
  'the sandbox is a provider like any other',
  { skip: process.platform !== 'darwin' },
  () => {
    for (const test of environmentProviderConformance({
      waitMs: 20_000,
      async subject() {
        const w = await sandboxWorld()
        return {
          provider: w.provider,
          binding,
          scope: binding.scope,
          tenant,
          facility: 'command',
          dispose: () => w.close(),
        }
      },
    }))
      it(test.name, () => runConformanceCase(test))
  },
)
