// @module-tag slow
import { expect, it } from 'vitest'
import { bodyOf, savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { endedRuns, sendInput } from '../authorization/release-flow-support.ts'

it(
  'without the Plugin of the IM every other row starts, an agent that names the tool as one it can do without works, and nothing of the IM is there (HS-93)',
  { timeout: 200_000 },
  async () => {
    const requests: Asked[] = []
    const script = toolCallsByRequest(asked => {
      requests.push(asked)
      return []
    })
    const exit = await onReleaseTree({ script, withoutRows: ['im'] }, async tree => {
      const made = await tree.cli([
        'create-session',
        '--definition',
        'work',
        '--model',
        'openai/gpt-6-luna',
      ])
      expect(made.status, made.stderr).toBe(0)
      const session = String(bodyOf(made)['session'])
      await sendInput(tree, session, 'hello')
      await endedRuns(tree, session, 1)
      const tools = requests.flatMap(({ tools }) => tools.map(({ name }) => name))
      expect(tools).toContain('Files')
      expect(tools).not.toContain('IM')
      const tenant = tenantOf(savedTenant(tree.home))
      const asked = await tree.clients.im['read-accounts']({ tenant }).catch(() => null)
      expect(asked?.outcome).not.toBe('succeeded')
    })
    expect(exit).toBe(0)
  },
)
