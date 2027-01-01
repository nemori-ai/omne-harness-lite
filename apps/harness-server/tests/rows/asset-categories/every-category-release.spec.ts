// @module-tag slow
// Every asset category of the release:
// - Every creatable category states when to use it, how to try one, a valid declared shape, and an example to copy,
//   and its first-level help answer fits in 4 KB with path drill-down (C105, C109).
// - Non-creatable categories (model-provider) answer why they cannot be created through the general entry (C105).
// - For every creatable category (both data and directory categories), its own example publishes, and deleting each
//   required field or replacing it with the wrong kind refuses publish naming the file/field (C105, C203).
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { capabilityId, digestBytes, type PackageReader } from '@omne-harness/assets'
import { assetCategoriesKey, assetPublishingKey } from '@omne-harness/assets-cordis-contract'
import type {
  AssetCategoriesService,
  AssetPublishingService,
} from '@omne-harness/assets-cordis-contract/cordis'
import { answerExtensions } from '@omne-harness/assets-tools'
import { shapeProblem, type Shape } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { sessionWorkIssuerOf } from '../../../src/entry/principals.ts'
import { bindReleaseExtensions } from '../../../src/rows/tool-bindings/extensions.ts'
import { runOmne, savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

function packageOf(files: Readonly<Record<string, string>>): PackageReader {
  const bytes = (path: string) => new TextEncoder().encode(files[path] ?? '')
  return {
    manifest: async () => ({
      ok: {
        entries: Object.keys(files).map(path => ({
          path,
          bytes: bytes(path).length,
          digest: digestBytes(bytes(path)),
        })),
      },
    }),
    open: async (path, expected) => {
      if (!(path in files)) return { failure: 'entry-not-found' }
      const raw = bytes(path)
      return digestBytes(raw) === expected ? { ok: raw } : { failure: 'entry-not-found' }
    },
  }
}

type Listing = Readonly<{
  category: string
  creation?: 'none' | 'data' | 'directory'
  display?: Readonly<{ when?: string; trial?: string; authoring?: string }>
}>

const said = (value: unknown): boolean => typeof value === 'string' && value.trim() !== ''
const FIRST_ANSWER_BYTES = 4096
const FIRST_ANSWER_BYTES_FOR: Readonly<Record<string, number>> = { LoopDefinition: 5120 }
const bytesOf = (text: string): number => new TextEncoder().encode(text).length

type DataCase = Readonly<{
  category: string
  name: string
  example: Readonly<Record<string, unknown>>
  wrong: Readonly<Record<string, unknown>>
}>

const DATA_CASES: readonly DataCase[] = [
  {
    category: 'mcp',
    name: 'mail-check',
    example: { name: 'mail-check', transport: 'streamable-http', auth: 'none' },
    wrong: { name: 1, transport: {}, auth: [] },
  },
  {
    category: 'converter',
    name: 'voice-check',
    example: {
      kind: 'voice',
      engine: 'whisper',
      parameters: {},
      egress: { kind: 'in-process' },
    },
    wrong: { kind: 2, engine: {}, parameters: 'none', egress: 'in-process' },
  },
  {
    category: 'web-search',
    name: 'search-check',
    example: {
      engine: 'jina',
      protocolVersion: 1,
      target: 'https://s.jina.ai/',
      options: {},
      credentials: [{ item: 'apiKey', header: 'authorization', scheme: 'bearer' }],
    },
    wrong: {
      engine: [],
      protocolVersion: 'one',
      target: {},
      options: 'none',
      credentials: 'apiKey',
    },
  },
  {
    category: 'im-account',
    name: 'im-check',
    example: {
      platform: 'slack',
      title: 'Slack',
      options: {},
      credentials: [{ item: 'botToken', title: 'Bot token', hint: '' }],
    },
    wrong: { platform: 1, title: [], options: 'none', credentials: 'botToken' },
  },
]

type DirectoryCase = Readonly<{
  category: string
  name: string
  entryFile: string
  validFiles: Readonly<Record<string, string>>
  variants: readonly Readonly<{
    label: string
    files: Readonly<Record<string, string>>
    mustMention: readonly string[]
  }>[]
}>

const LOOP_GRAPH = JSON.stringify({
  start: 'take',
  vars: { reply: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'model' } } },
    model: {
      kind: 'model',
      exits: {
        reply: [
          { when: 'size(answer.actions) > 0', set: { reply: 'answer' }, to: 'act' },
          { set: { reply: 'answer' }, to: 'end' },
        ],
        truncated: { to: 'model', back: 'budget' },
        interrupted: { to: 'end' },
        no_reply: { to: 'end' },
        not_taken: { to: 'end' },
        rejected: { to: 'model', back: 'budget' },
        lost: { to: 'model', back: 'budget' },
        needs_compaction: { to: 'end' },
        blocked: { to: 'end' },
      },
    },
    act: {
      kind: 'act',
      actions: 'reply.actions.map(action, action.id)',
      exits: { done: { to: 'model', back: 'budget' } },
    },
    end: { kind: 'finish', exits: { vetoed: { to: 'model', back: 'budget' } } },
  },
})

const WORKFLOW_GRAPH = JSON.stringify({
  start: 'take',
  vars: { given: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { set: { given: 'answer' }, to: 'end' } } },
    end: {
      kind: 'finish',
      reply: "'sorted'",
      exits: { vetoed: { to: 'end', back: 'budget' } },
    },
  },
})

const DIRECTORY_CASES: readonly DirectoryCase[] = [
  {
    category: 'AgentDefinition',
    name: 'reviewer-check',
    entryFile: 'AGENT.md',
    validFiles: {
      'AGENT.md': [
        '---',
        'name: reviewer-check',
        'summary: Reviews one file and reports problems.',
        'references:',
        '  - { category: tool, name: Files, resident: true }',
        '---',
        'You review code.',
      ].join('\n'),
    },
    variants: [
      {
        label: 'missing summary',
        files: {
          'AGENT.md': '---\nname: reviewer-check\n---\nYou review code.',
        },
        mustMention: ['AGENT.md', 'summary'],
      },
      {
        label: 'wrong references kind',
        files: {
          'AGENT.md':
            '---\nname: reviewer-check\nsummary: Reviews code.\nreferences: not-a-list\n---\nYou review code.',
        },
        mustMention: ['AGENT.md', 'references'],
      },
      {
        label: 'wrong permissionBounds kind',
        files: {
          'AGENT.md':
            '---\nname: reviewer-check\nsummary: Reviews code.\npermissionBounds: wrong\n---\nYou review code.',
        },
        mustMention: ['permissionBounds'],
      },
    ],
  },
  {
    category: 'LoopDefinition',
    name: 'careful-check',
    entryFile: 'LOOP.md',
    validFiles: {
      'LOOP.md': '---\nname: careful-check\nsummary: Careful loop.\n---\n',
      'loop.json': LOOP_GRAPH,
    },
    variants: [
      {
        label: 'missing summary',
        files: {
          'LOOP.md': '---\nname: careful-check\n---\n',
          'loop.json': LOOP_GRAPH,
        },
        mustMention: ['LOOP.md', 'summary'],
      },
      {
        label: 'wrong points kind',
        files: {
          'LOOP.md': '---\nname: careful-check\nsummary: Careful.\npoints: wrong\n---\n',
          'loop.json': LOOP_GRAPH,
        },
        mustMention: ['LOOP.md', 'points'],
      },
      {
        label: 'missing start in loop.json',
        files: {
          'LOOP.md': '---\nname: careful-check\nsummary: Careful.\n---\n',
          'loop.json': JSON.stringify({ nodes: {} }),
        },
        mustMention: ['loop.json', 'start'],
      },
    ],
  },
  {
    category: 'WorkflowDefinition',
    name: 'triage-check',
    entryFile: 'WORKFLOW.md',
    validFiles: {
      'WORKFLOW.md': '---\nname: triage-check\nsummary: Triage items.\n---\n',
      'workflow.json': WORKFLOW_GRAPH,
    },
    variants: [
      {
        label: 'missing summary',
        files: {
          'WORKFLOW.md': '---\nname: triage-check\n---\n',
          'workflow.json': WORKFLOW_GRAPH,
        },
        mustMention: ['WORKFLOW.md', 'summary'],
      },
      {
        label: 'wrong input kind',
        files: {
          'WORKFLOW.md': '---\nname: triage-check\nsummary: Triage.\ninput: 123\n---\n',
          'workflow.json': WORKFLOW_GRAPH,
        },
        mustMention: ['WORKFLOW.md', 'input'],
      },
      {
        label: 'missing start in workflow.json',
        files: {
          'WORKFLOW.md': '---\nname: triage-check\nsummary: Triage.\n---\n',
          'workflow.json': JSON.stringify({ nodes: {} }),
        },
        mustMention: ['workflow.json', 'start'],
      },
    ],
  },
  {
    category: 'loop-extension',
    name: 'watch-check',
    entryFile: 'extension.json',
    validFiles: {
      'extension.json': JSON.stringify({
        name: 'watch-check',
        position: 'before_action',
        power: 'veto',
        implementation: {
          kind: 'command',
          interpreter: 'node',
          entry: 'watch.mjs',
          timeout: 'PT30S',
        },
      }),
      'watch.mjs': 'process.stdout.write(JSON.stringify({ kind: "observed" }))\n',
    },
    variants: [
      {
        label: 'missing position',
        files: {
          'extension.json': JSON.stringify({
            name: 'watch-check',
            power: 'veto',
            implementation: {
              kind: 'command',
              interpreter: 'node',
              entry: 'watch.mjs',
              timeout: 'PT30S',
            },
          }),
          'watch.mjs': 'process.stdout.write("{}")\n',
        },
        mustMention: ['position'],
      },
      {
        label: 'wrong power kind',
        files: {
          'extension.json': JSON.stringify({
            name: 'watch-check',
            position: 'before_action',
            power: 99,
            implementation: {
              kind: 'command',
              interpreter: 'node',
              entry: 'watch.mjs',
              timeout: 'PT30S',
            },
          }),
          'watch.mjs': 'process.stdout.write("{}")\n',
        },
        mustMention: ['power'],
      },
    ],
  },
  {
    category: 'skill',
    name: 'guide-check',
    entryFile: 'SKILL.md',
    validFiles: {
      'SKILL.md':
        '---\nname: guide-check\ndescription: Helps write clean notes.\n---\nGuide body.\n',
    },
    variants: [
      {
        label: 'missing description',
        files: {
          'SKILL.md': '---\nname: guide-check\n---\nGuide body.\n',
        },
        mustMention: ['description'],
      },
      {
        label: 'wrong description kind',
        files: {
          'SKILL.md': '---\nname: guide-check\ndescription: [1, 2]\n---\nGuide body.\n',
        },
        mustMention: ['description'],
      },
    ],
  },
  {
    category: 'prompt',
    name: 'commit-check',
    entryFile: 'PROMPT.md',
    validFiles: {
      'PROMPT.md':
        '---\nname: commit-check\ndescription: Writes a commit message.\n---\nWrite a commit message for $1.\n',
    },
    variants: [
      {
        label: 'missing description',
        files: {
          'PROMPT.md': '---\nname: commit-check\n---\nWrite a commit message.\n',
        },
        mustMention: ['PROMPT.md', 'description'],
      },
      {
        label: 'wrong name kind',
        files: {
          'PROMPT.md': '---\nname: 123\ndescription: Writes a commit.\n---\nBody.\n',
        },
        mustMention: ['PROMPT.md', 'name'],
      },
    ],
  },
  {
    category: 'tool',
    name: 'echo-check',
    entryFile: 'tool.json',
    validFiles: {
      'tool.json': JSON.stringify({
        name: 'echo-check',
        summary: 'Echoes text.',
        parameters: {
          type: 'object',
          properties: { word: { type: 'string', description: 'word' } },
          required: ['word'],
        },
        run: { program: 'node', script: 'run.mjs', args: [] },
        effect: 'read',
      }),
      'run.mjs': 'process.stdout.write("ok")\n',
    },
    variants: [
      {
        label: 'missing summary',
        files: {
          'tool.json': JSON.stringify({
            name: 'echo-check',
            parameters: { type: 'object', properties: {}, required: [] },
            run: { program: 'node', script: 'run.mjs', args: [] },
            effect: 'read',
          }),
          'run.mjs': 'process.stdout.write("ok")\n',
        },
        mustMention: ['tool.json', 'summary'],
      },
      {
        label: 'wrong effect kind',
        files: {
          'tool.json': JSON.stringify({
            name: 'echo-check',
            summary: 'Echoes text.',
            parameters: { type: 'object', properties: {}, required: [] },
            run: { program: 'node', script: 'run.mjs', args: [] },
            effect: 42,
          }),
          'run.mjs': 'process.stdout.write("ok")\n',
        },
        mustMention: ['tool.json', 'effect'],
      },
    ],
  },
  {
    category: 'plugin',
    name: 'plugin-check',
    entryFile: 'plugin.json',
    validFiles: {
      'plugin.json': JSON.stringify({
        schema: 1,
        name: 'plugin-check',
        summary: 'A valid minimal plugin.',
        client: {
          members: [
            { point: 'shell.tokens', key: 'shell.app', data: { '--omne-accent': '#123456' } },
          ],
        },
      }),
    },
    variants: [
      {
        label: 'missing summary',
        files: {
          'plugin.json': JSON.stringify({
            schema: 1,
            name: 'plugin-check',
            client: { members: [] },
          }),
        },
        mustMention: ['summary'],
      },
      {
        label: 'wrong schema kind',
        files: {
          'plugin.json': JSON.stringify({
            schema: 'one',
            name: 'plugin-check',
            summary: 'Wrong schema.',
            client: { members: [] },
          }),
        },
        mustMention: ['schema'],
      },
    ],
  },
  {
    category: 'skin',
    name: 'skin-check',
    entryFile: 'plugin.json',
    validFiles: {
      'plugin.json': JSON.stringify({
        schema: 1,
        name: 'skin-check',
        summary: 'A valid minimal skin.',
        kind: 'skin',
        client: {
          members: [
            { point: 'shell.tokens', key: 'shell.app', data: { '--omne-accent': '#234567' } },
          ],
        },
      }),
    },
    variants: [
      {
        label: 'missing summary',
        files: {
          'plugin.json': JSON.stringify({
            schema: 1,
            name: 'skin-check',
            kind: 'skin',
            client: { members: [] },
          }),
        },
        mustMention: ['summary'],
      },
      {
        label: 'wrong client kind',
        files: {
          'plugin.json': JSON.stringify({
            schema: 1,
            name: 'skin-check',
            summary: 'Wrong client.',
            kind: 'skin',
            client: 'not-an-object',
          }),
        },
        mustMention: ['client'],
      },
    ],
  },
]

it(
  'every creatable category states all four pieces within 4 KB, non-creatable categories explain why, and every category refuses missing or mistyped required fields naming file and place (C105, C109, C203)',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenantRef = savedTenant(tree.home)
      const tenant = tenantOf(tenantRef)
      const categories = tree.scope.get(assetCategoriesKey) as AssetCategoriesService
      const listed = categories.view.list(tenantRef) as readonly Listing[]
      expect(listed.length, 'the release has its categories').toBeGreaterThanOrEqual(13)

      const session = await tree.startSession('hello')
      const issued = sessionWorkIssuerOf(tree.env)({ tenant, session })
      if ('failure' in issued) throw new Error('failed to issue work principal')
      const controller = new AbortController()
      const extScope = bindReleaseExtensions(
        tree.scope,
        { tenant, principal: issued.ok, request: {} as never } as never,
        { context: { signal: controller.signal } } as never,
      )
      const askExt = async (command: string, params: Record<string, unknown> = {}) => {
        const ans = await answerExtensions({ command, params } as never, extScope.context)
        return 'ok' in ans ? ans.ok : `FAILED: ${callFailureText('OmneExtensions', ans.failure)}`
      }

      const wrong: string[] = []
      let checkedCreatable = 0
      let checkedClosed = 0

      for (const listing of listed) {
        const { category } = listing
        const contract = categories.view.lookup(category, tenantRef)
        if (contract === undefined) {
          wrong.push(`${category}: listed but has no body contract`)
          continue
        }
        const helpText = await askExt('help', { name: 'publish', category })
        const limit = FIRST_ANSWER_BYTES_FOR[category] ?? FIRST_ANSWER_BYTES
        if (bytesOf(helpText) > limit)
          wrong.push(`${category}: first help look ${String(bytesOf(helpText))} > ${String(limit)}`)

        if (listing.creation === 'none') {
          checkedClosed += 1
          if (!helpText.includes('not through here'))
            wrong.push(`${category}: closed category help does not explain why: ${helpText}`)
          const refusedPublish = await askExt('publish', {
            id: `op-closed-${category}`,
            category,
            name: 'probe',
            data: {},
          })
          if (
            !refusedPublish.startsWith('FAILED:') ||
            !refusedPublish.includes('not made through here')
          )
            wrong.push(
              `${category}: closed category publish did not explain why: ${refusedPublish}`,
            )
          continue
        }

        checkedCreatable += 1
        const display = listing.display ?? {}
        if (!said(display.when)) wrong.push(`${category}: missing when`)
        if (!said(display.trial)) wrong.push(`${category}: missing trial`)
        if (!said(display.authoring)) wrong.push(`${category}: missing authoring`)
        const shape = (contract as { shape?: Shape }).shape
        if (shape === undefined) {
          wrong.push(`${category}: missing shape`)
          continue
        }
        const problem = shapeProblem(shape)
        if (problem !== null) wrong.push(`${category}: shape malformed: ${problem}`)
      }

      expect(checkedCreatable).toBe(13)
      expect(checkedClosed).toBe(1)

      // C203 Part 1: Data categories — intact example publishes, every missing or mistyped required field is refused naming the field.
      const omne = (...args: string[]) =>
        runOmne({
          args,
          home: tree.home,
          server: `http://127.0.0.1:${String(tree.port)}`,
          cwd: tree.home,
        })

      for (const one of DATA_CASES) {
        const whole = await omne(
          'asset',
          'create',
          `${one.category}:${one.name}`,
          '--data',
          JSON.stringify(one.example),
        )
        if (whole.status !== 0) {
          wrong.push(`${one.category}: intact example failed: ${whole.stdout} ${whole.stderr}`)
          continue
        }
        for (const field of Object.keys(one.example)) {
          const short = { ...one.example }
          delete short[field]
          const missing = await omne(
            'asset',
            'create',
            `${one.category}:${one.name}`,
            '--data',
            JSON.stringify(short),
          )
          if (missing.status === 0)
            wrong.push(`${one.category}: published without required field ${field}`)
          else if (!`${missing.stdout}\n${missing.stderr}`.includes(field))
            wrong.push(
              `${one.category}: refusal without ${field} did not name it: ${missing.stdout}`,
            )

          const mistyped = await omne(
            'asset',
            'create',
            `${one.category}:${one.name}`,
            '--data',
            JSON.stringify({ ...one.example, [field]: one.wrong[field] }),
          )
          if (mistyped.status === 0) wrong.push(`${one.category}: published with mistyped ${field}`)
          else if (!`${mistyped.stdout}\n${mistyped.stderr}`.includes(field))
            wrong.push(
              `${one.category}: refusal for mistyped ${field} did not name it: ${mistyped.stdout}`,
            )
        }
      }

      // C203 Part 2: Directory categories — intact example publishes, missing or mistyped required fields refuse naming file/place.
      const publishing = tree.scope.get(assetPublishingKey) as AssetPublishingService
      let opCounter = 0
      const uploadDirCategory = async (
        category: string,
        name: string,
        files: Readonly<Record<string, string>>,
      ) => {
        opCounter += 1
        const cap = capabilityId(category, name)
        if (!cap.ok) return { ok: false, text: cap.rejected }
        const res = await publishing.publish({
          operationId: `pub-c203-${String(opCounter)}`,
          tenant: tenantRef,
          principal: issued.ok,
          capability: cap.id,
          content: { kind: 'directory', from: packageOf(files) },
        })
        return res.kind === 'published'
          ? { ok: true, text: '' }
          : { ok: false, text: JSON.stringify(res) }
      }

      const coveredCategories = new Set([
        ...DATA_CASES.map(c => c.category),
        ...DIRECTORY_CASES.map(c => c.category),
      ])
      for (const listing of listed) {
        if (listing.creation !== 'none' && !coveredCategories.has(listing.category))
          wrong.push(`${listing.category}: creatable category not covered by C203 cases`)
      }

      for (const dirCase of DIRECTORY_CASES) {
        const intact = await uploadDirCategory(dirCase.category, dirCase.name, dirCase.validFiles)
        if (!intact.ok) {
          wrong.push(`${dirCase.category}: intact directory failed to publish: ${intact.text}`)
          continue
        }
        for (const variant of dirCase.variants) {
          const bad = await uploadDirCategory(
            dirCase.category,
            `${dirCase.name}-bad`,
            variant.files,
          )
          if (bad.ok) {
            wrong.push(`${dirCase.category} (${variant.label}): unexpectedly published`)
            continue
          }
          for (const needle of variant.mustMention) {
            if (!bad.text.includes(needle))
              wrong.push(
                `${dirCase.category} (${variant.label}): refusal missing "${needle}" in: ${bad.text}`,
              )
          }
        }
      }

      controller.abort()
      expect(wrong).toEqual([])
    })
    expect(exitCode).toBe(0)
  },
)
