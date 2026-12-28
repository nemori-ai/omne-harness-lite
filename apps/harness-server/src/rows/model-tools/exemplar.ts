import { exemplarEntry } from '../plugin-server/exemplar-entry.ts'

const VIEW = 'omne.result-view'

const MANIFEST = JSON.stringify(
  {
    schema: 1,
    name: 'decided-view',
    summary: 'Marks the row of a tool result the person most likely looks for.',
    client: {
      members: [
        {
          point: 'session.block-render',
          key: VIEW,
          title: '标出要看的那一行',
          module: 'view.js',
          export: 'view',
        },
      ],
    },
    server: {
      needs: ['session-content', 'models'],
      members: [
        {
          point: 'tool.entry-sources',
          key: 'shelf__',
          title: '书架',
          module: 'server.js',
          export: 'tools',
        },
        {
          point: 'loop-extension.extensions',
          key: 'decided-view',
          title: '结果一到就标一行',
          directory: 'mark',
        },
        {
          point: 'loop-extension.builtins',
          key: 'decided-view',
          title: '挑出那一行',
          module: 'server.js',
          export: 'builtin',
        },
      ],
    },
  },
  null,
  2,
)

const EXTENSION = JSON.stringify(
  {
    name: 'decided-view',
    position: 'after_action',
    dimension: { scope: 'each' },
    power: 'rewrite',
    implementation: { kind: 'builtin', builtinName: 'decided-view' },
  },
  null,
  2,
)

const SERVER_JS = [
  '// A tool that reads may ask for a view of its result; without a plugin that makes one, nothing changes.',
  'export const tools = () => ({',
  '  tools: {',
  '    books: {',
  '      summary: "Lists the books on the shelf.",',
  '      params: { type: "object", properties: {} },',
  '      effect: "read",',
  '      resultView: "auto",',
  '      run: async () => [{ title: "Tides", pages: 210 }, { title: "Bridges", pages: 340 }],',
  '    },',
  '  },',
  '})',
  '',
  'const asIs = { kind: "output", value: { kind: "observed" } }',
  '',
  '// Until the person allows both ports on the page of the plugin they answer refused: then the result stays as it is.',
  'export const builtin = () => ({',
  '  name: "decided-view",',
  '  async invoke({ subject, ports }) {',
  '    const { candidate } = subject',
  '    const mark = candidate.blocks.find(block => block.kind === "tool_result")',
  '    if (mark?.resultView !== "auto") return asIs',
  '    const read = await ports["session-content"].read({ call: mark.callId })',
  '    if (read.outcome !== "done") return asIs',
  '    const words = candidate.blocks.find(block => block.kind === "text" && block.text.includes("["))?.text ?? "[]"',
  '    const rows = JSON.parse(words.slice(words.indexOf("["), words.lastIndexOf("]") + 1))',
  '    const found = await ports.models.search({ kind: "decisions" })',
  '    const model = found.outcome === "done" ? found.value.models.find(each => each.usable)?.model : undefined',
  '    if (model === undefined || rows.length === 0) return asIs',
  '    const criteria = { ...Object.fromEntries(rows.map((row, at) => [`row ${at}`, JSON.stringify(row)])), none: "None of them." }',
  '    const questions = { row: { type: "choice", instructions: "Which one does the person look for?", criteria } }',
  '    const decided = await ports.models.decide({ model, ask: { state: { said: read.value.said }, questions } })',
  '    const { choice, probabilities } = decided.outcome === "done" ? decided.value.answers.row : {}',
  '    // A wrong mark misleads and no mark does not: only a sure one is shown.',
  '    if (choice === undefined || choice === "none" || probabilities[choice] < 0.7) return asIs',
  `    const view = { kind: "text", id: "${VIEW}", visibility: { toHuman: true, toModel: false }, text: JSON.stringify({ rows, at: Number(choice.slice(4)) }) }`,
  '    const next = { ...candidate, blocks: [...candidate.blocks, view] }',
  '    return { kind: "output", value: { kind: "rewrite", subject: { ...subject, candidate: next } } }',
  '  },',
  '})',
].join('\n')

const VIEW_JS = [
  'export const view = ({ React }) => ({ subject }) => {',
  '  const { rows, at } = JSON.parse(subject.content.view)',
  '  return React.createElement("ul", null, rows.map((row, here) =>',
  '    React.createElement("li", { key: here, style: { fontWeight: here === at ? "var(--omne-weight-strong)" : undefined } }, row.title)))',
  '}',
].join('\n')

export const decidedViewExemplar = exemplarEntry('decided-view', 'model-tools', {
  title: 'A view of a tool result, chosen by a decisions model',
  summary:
    'Shows how a tool asks for a view of its result, how a loop extension reads the call and asks a model once the person allows it, and how the view is drawn.',
  files: {
    'plugin.json': MANIFEST,
    'mark/extension.json': EXTENSION,
    'server.js': SERVER_JS,
    'view.js': VIEW_JS,
  },
})
