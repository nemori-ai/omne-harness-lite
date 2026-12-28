import type { Rule, SourceFile, Violation } from '@omne-harness/repo-toolchain/core/rule'

const RULE_ID = 'extension-surface-no-concrete-names'

const TOOL_DECLARATION_FILES: ReadonlySet<string> = new Set([
  'packages/plugin/plugin-tools/src/author.ts',
  'packages/plugin/plugin-tools/src/protocol.ts',
  'packages/assets/assets-tools/src/author.ts',
  'packages/assets/assets-tools/src/protocol.ts',
])

const OFFICIAL_PROMPT = /^packages\/(?:official-agents|deep-research)\/.*\/AGENT\.md$/u

const DOMAIN_HOSTS = [
  'access',
  'agent',
  'assets',
  'calendar',
  'canvas',
  'connection',
  'desk',
  'desktop',
  'dispatch',
  'drb',
  'dynamis',
  'execution',
  'goal',
  'governance',
  'harness',
  'human-intervention',
  'identity',
  'live',
  'loop-extension',
  'mcp',
  'media',
  'model',
  'notification',
  'plugin',
  'request-context',
  'runtime-context',
  'schedule',
  'session',
  'settings',
  'shell',
  'skill',
  'slash-command',
  'tool',
  'usage',
  'web',
  'work-unit',
  'workspace',
] as const

const CONCRETE_CATEGORIES = [
  'AgentDefinition',
  'LoopDefinition',
  'WorkflowDefinition',
  'converter',
  'loop-extension',
  'mcp',
  'model-provider',
  'plugin',
  'prompt',
  'skill',
  'skin',
  'tool',
  'web-search',
] as const

const CONCRETE_PORTS = [
  'intake',
  'notifications',
  'observe',
  'outbound',
  'sessions',
  'storage',
] as const

const CONCRETE_UI_PARTS = [
  'PageColumn',
  'PageHeader',
  'LoadingState',
  'InlineNotice',
  'IconButton',
  'ui-kit',
] as const

const POINT_PATTERN = new RegExp(`\\b(?:${DOMAIN_HOSTS.join('|')})\\.[a-z][a-z0-9.-]*\\b`, 'gu')
const UI_PREFIX_PATTERN = /\bui\.[A-Z][A-Za-z0-9]*\b/gu
const CATEGORY_QUOTED = new RegExp(
  `(?:\\bcategory\\s*[=:]\\s*['"\`]?|['"\`])(${CONCRETE_CATEGORIES.join('|')})(?:['"\`]|\\b)`,
  'gu',
)
const PORT_PATTERN = new RegExp(
  `\\b(?:ports\\.(?:${CONCRETE_PORTS.join('|')})|port\\s+['"\`](?:${CONCRETE_PORTS.join('|')})['"\`])\\b`,
  'gu',
)
const UI_PART_PATTERN = new RegExp(`\\b(?:${CONCRETE_UI_PARTS.join('|')})\\b`, 'gu')

type Matcher = Readonly<{ pattern: RegExp; label: string }>

const SOURCE_MATCHERS: readonly Matcher[] = [
  { pattern: POINT_PATTERN, label: '工具声明写了具体点名' },
  { pattern: UI_PREFIX_PATTERN, label: '工具声明写了具体界面件名' },
  { pattern: PORT_PATTERN, label: '工具声明写了具体口名' },
  { pattern: UI_PART_PATTERN, label: '工具声明写了具体界面件名' },
  { pattern: CATEGORY_QUOTED, label: '工具声明写了具体类别名' },
]

const PROMPT_MATCHERS: readonly Matcher[] = [
  { pattern: POINT_PATTERN, label: '官方 Agent 的提示词写了具体点名或部位名' },
  { pattern: PORT_PATTERN, label: '官方 Agent 的提示词写了具体口名' },
  { pattern: UI_PART_PATTERN, label: '官方 Agent 的提示词写了具体界面件名' },
]

function collectMatches(
  text: string,
  matchers: readonly Matcher[],
  path: string,
  line: number,
): Violation[] {
  const out: Violation[] = []
  for (const { pattern, label } of matchers) {
    for (const match of text.matchAll(pattern)) {
      const hit = match[1] ?? match[0]
      out.push({ rule: RULE_ID, path, line, message: `${label} ${hit}` })
    }
  }
  return out
}

function isCodeProseLine(line: string): boolean {
  const trimmed = line.trim()
  if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) return false
  if (/^\s*(?:import|export)\b/u.test(line)) return false
  return !line.includes('@omne-harness/') && !line.includes('.ts')
}

function scanStringsInSource(file: SourceFile): Violation[] {
  return file.text
    .split('\n')
    .flatMap((line, idx) =>
      isCodeProseLine(line) ? collectMatches(line, SOURCE_MATCHERS, file.path, idx + 1) : [],
    )
}

const scanPrompt = (file: SourceFile): Violation[] =>
  file.text
    .split('\n')
    .flatMap((line, index) => collectMatches(line, PROMPT_MATCHERS, file.path, index + 1))

export const extensionSurfaceNoConcreteNames: Rule = {
  id: RULE_ID,
  source: 'packages/plugin/SPEC.md 给 agent 的工具',
  description:
    '给 agent 的两个拓展工具声明与官方 Agent 的提示词里不写任何具体的点名、口名、件名；工具声明里也不写类别名',
  check(files) {
    return files.flatMap(file => {
      if (TOOL_DECLARATION_FILES.has(file.path)) return scanStringsInSource(file)
      if (OFFICIAL_PROMPT.test(file.path)) return scanPrompt(file)
      return []
    })
  },
}
