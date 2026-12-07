import { describe, expect, it } from 'vitest'
import type { SourceFile } from '@omne-harness/repo-toolchain'
import { RULES, oneLoop } from '../src/rules/index.ts'

const file = (path: string, text: string): SourceFile => ({ path, text })
const check = (...files: SourceFile[]) => oneLoop.check(files).map(v => `${v.path}:${v.line}`)

describe('one-loop (AG-47, AG-58)', () => {
  it('is in the standing rule set', () => {
    expect(RULES).toContain(oneLoop)
  })

  it.each([
    'AgentCheckpoint',
    'AgentEvaluator',
    'agentEvaluator',
    'agentCheckpointSchema',
    'createExecutionCoordinator',
    'createResumedCoordinator',
  ])('refuses %s wherever it is written as code', name => {
    const path = 'apps/harness-server/src/rows/agent-host/entries.ts'
    expect(check(file(path, `const a = 1\nexport const b = ${name}`))).toEqual([`${path}:2`])
  })

  it.each([
    'LoopPrograms',
    'LoopProgramCall',
    'LoopProgramOutcome',
    'LoopProgramRun',
    'LoopProgramsService',
    'agentLoopPrograms',
    'agentLoopProgramsKey',
    'LoopScript',
    'scriptedLoops',
    'LOOP_SCRIPT',
    'OFFICIAL_SCRIPT',
  ])('refuses %s, a name of running a program as a loop (AG-58)', name => {
    const path = 'packages/agent/agent-host-local/src/host-plugin.ts'
    expect(check(file(path, `const a = 1\nexport const b = ${name}`))).toEqual([`${path}:2`])
    expect(check(file(path, `// ${name} is gone\nconst text = '${name}'`))).toEqual([])
  })

  it('refuses a file under the old loop directory, as the scan gives paths', () => {
    expect(check(file('agent/agent/src/loop/drive.ts', 'export const a = 1'))).toEqual([
      'agent/agent/src/loop/drive.ts:1',
    ])
    expect(check(file('agent/agent/src/engine/drive.ts', 'export const a = 1'))).toEqual([])
  })

  it("refuses POSITIONS in Agent's packages and where it comes from Agent's contract", () => {
    const own = 'packages/agent/agent-contract/src/extensions.ts'
    const imported = 'packages/goal/goal-check/src/check.ts'
    expect(check(file(own, "export const POSITIONS = ['execution_started'] as const"))).toEqual([
      `${own}:1`,
    ])
    expect(
      check(file(imported, "import { POSITIONS } from '@omne-harness/agent-contract'")),
    ).toEqual([`${imported}:1`])
  })

  it('lets a POSITIONS of another domain, strings and comments pass', () => {
    const layout = 'packages/usage/usage-ui/src/model/layout.ts'
    const quoted = 'packages/agent/agent/src/engine/note.ts'
    expect(
      check(
        file(layout, "export const POSITIONS = ['tenant', 'session', 'status'] as const"),
        file(quoted, "// AgentCheckpoint is gone\nconst text = 'createExecutionCoordinator'"),
      ),
    ).toEqual([])
  })
})
