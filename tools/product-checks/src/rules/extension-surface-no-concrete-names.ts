import type { Rule, SourceFile, Violation } from '@omne-harness/repo-toolchain/core/rule'

const RULE_ID = 'extension-surface-no-concrete-names'

const TOOL_DECLARATION_FILES: ReadonlySet<string> = new Set([
  'packages/plugin/plugin-tools/src/author.ts',
  'packages/plugin/plugin-tools/src/protocol.ts',
  'packages/assets/assets-tools/src/author.ts',
  'packages/assets/assets-tools/src/protocol.ts',
])

const SERVE_DISTRIBUTION = 'apps/harness-server/config/serve.distribution.json'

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
const CATEGORY_WORD = new RegExp(`\\b(${CONCRETE_CATEGORIES.join('|')})\\b`, 'gu')
const PORT_PATTERN = new RegExp(
  `\\b(?:ports\\.(?:${CONCRETE_PORTS.join('|')})|port\\s+['"\`](?:${CONCRETE_PORTS.join('|')})['"\`])\\b`,
  'gu',
)
const UI_PART_PATTERN = new RegExp(`\\b(?:${CONCRETE_UI_PARTS.join('|')})\\b`, 'gu')

const ALLOWED_PROMPT_KEYS: ReadonlySet<string> = new Set([
  'session.working-directory',
  'session.workspace-guidance',
])

type Matcher = Readonly<{
  pattern: RegExp
  label: string
  skip?: ReadonlySet<string>
}>

const SOURCE_MATCHERS: readonly Matcher[] = [
  { pattern: POINT_PATTERN, label: '工具声明写了具体点名' },
  { pattern: UI_PREFIX_PATTERN, label: '工具声明写了具体界面件名' },
  { pattern: PORT_PATTERN, label: '工具声明写了具体口名' },
  { pattern: UI_PART_PATTERN, label: '工具声明写了具体界面件名' },
  { pattern: CATEGORY_QUOTED, label: '工具声明写了具体类别名' },
]

const PROMPT_MATCHERS: readonly Matcher[] = [
  {
    pattern: POINT_PATTERN,
    label: '系统提示词 extensions 段写了具体点名或部位名',
    skip: ALLOWED_PROMPT_KEYS,
  },
  { pattern: CATEGORY_WORD, label: '系统提示词 extensions 段写了具体类别名' },
  { pattern: PORT_PATTERN, label: '系统提示词 extensions 段写了具体口名' },
  { pattern: UI_PART_PATTERN, label: '系统提示词 extensions 段写了具体界面件名' },
]

function collectMatches(
  text: string,
  matchers: readonly Matcher[],
  path: string,
  line: number,
): Violation[] {
  const out: Violation[] = []
  for (const { pattern, label, skip } of matchers) {
    for (const match of text.matchAll(pattern)) {
      const hit = match[1] ?? match[0]
      if (skip?.has(hit)) continue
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

type DistributionShape = {
  rows?: {
    id?: string
    config?: {
      mappings?: {
        definition?: { instructions?: { id?: string; text?: string }[] }
      }[]
    }
  }[]
}

function extensionTextsOf(raw: string): readonly string[] {
  let parsed: DistributionShape
  try {
    parsed = JSON.parse(raw) as DistributionShape
  } catch {
    return []
  }
  const adoptions = parsed.rows?.find(row => row.id === 'agent-adoptions')
  const mappings = adoptions?.config?.mappings ?? []
  return mappings
    .flatMap(mapping => mapping.definition?.instructions ?? [])
    .filter(sec => sec.id === 'extensions' && typeof sec.text === 'string')
    .map(sec => sec.text as string)
}

function scanDistributionPrompts(file: SourceFile): Violation[] {
  const anchor = file.text.indexOf('"id": "extensions"')
  const lineAt = anchor < 0 ? 1 : file.text.slice(0, anchor).split('\n').length
  return extensionTextsOf(file.text).flatMap(text =>
    collectMatches(text, PROMPT_MATCHERS, file.path, lineAt),
  )
}

export const extensionSurfaceNoConcreteNames: Rule = {
  id: RULE_ID,
  source: 'packages/plugin/SPEC.md 给 agent 的工具',
  description:
    '给 agent 的两个拓展工具声明与系统提示词 extensions 段里不写任何具体的点名、口名、件名、类别名',
  check(files) {
    return files.flatMap(file => {
      if (TOOL_DECLARATION_FILES.has(file.path)) return scanStringsInSource(file)
      if (file.path === SERVE_DISTRIBUTION) return scanDistributionPrompts(file)
      return []
    })
  },
}
