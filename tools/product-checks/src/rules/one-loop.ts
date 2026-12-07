import ts from '@typescript/typescript6'
import type { Rule, Violation } from '@omne-harness/repo-toolchain/core/rule'
import { lineAt } from '@omne-harness/repo-toolchain/core/source-text'
import { syntaxOf, visitSyntax } from '@omne-harness/repo-toolchain/core/syntax'

const RULE_ID = 'one-loop'
const RETIRED = new Set([
  'AgentCheckpoint',
  'AgentEvaluator',
  'agentEvaluator',
  'agentCheckpointSchema',
  'createExecutionCoordinator',
  'createResumedCoordinator',
])
const SCRIPTED = new Set([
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
])
const POSITIONS = 'POSITIONS'
const AGENT_CONTRACT = '@omne-harness/agent-contract'
const OLD_LOOP = /(^|\/)agent\/agent\/src\/loop\//u
const AGENT_SIDE = /(^|\/)(agent|loop-extension)\/[a-z-]+\//u

// The module an import or export specifier names: three steps up for an import, two for an export.
function moduleOf(node: ts.Identifier): ts.Expression | undefined {
  const specifier = node.parent
  if (ts.isImportSpecifier(specifier)) return specifier.parent.parent.parent.moduleSpecifier
  if (ts.isExportSpecifier(specifier)) return specifier.parent.parent.moduleSpecifier
  return undefined
}

// `POSITIONS` is a common name: it counts in Agent's own packages, or where it comes from Agent's contract.
function fromAgentContract(node: ts.Identifier): boolean {
  const from = moduleOf(node)
  return from !== undefined && ts.isStringLiteral(from) && from.text === AGENT_CONTRACT
}

function faultOf(node: ts.Node, path: string): string | undefined {
  if (!ts.isIdentifier(node)) return undefined
  if (RETIRED.has(node.text)) return `${node.text} 属于删掉的现行的环；Agent 只剩引擎一种推进`
  if (SCRIPTED.has(node.text))
    return `${node.text} 属于删掉的「把一段程序当环来跑」；环只有环图一种表示`
  if (node.text !== POSITIONS) return undefined
  return AGENT_SIDE.test(path) || fromAgentContract(node)
    ? 'POSITIONS 是旧环的位置枚举；Agent 的点是 AGENT_POINTS，环的点写成 <环名>.<点名>'
    : undefined
}

export const oneLoop: Rule = {
  id: RULE_ID,
  source: 'packages/agent/SPEC.md#不变式 · AG-47、AG-58',
  description:
    '只剩一套环、一种表示：packages/agent/agent/src/loop/ 下没有文件；现行的环、检查点与求值器的符号、旧的位置枚举 POSITIONS、把一段程序当环来跑的设施的符号不再出现',
  check(files) {
    const out: Violation[] = []
    for (const file of files) {
      if (OLD_LOOP.test(file.path)) {
        out.push({ rule: RULE_ID, path: file.path, line: 1, message: '现行的环的目录回来了' })
        continue
      }
      const syntax = syntaxOf(file)
      visitSyntax(syntax, node => {
        const message = faultOf(node, file.path)
        if (message === undefined) return
        const line = lineAt(file.text, node.getStart(syntax))
        out.push({ rule: RULE_ID, path: file.path, line, message })
      })
    }
    return out
  },
}
