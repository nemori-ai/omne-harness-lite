import { exemplarEntry } from '../plugin-server/exemplar-entry.ts'

const MANIFEST = JSON.stringify(
  {
    schema: 1,
    name: 'canvas-drb-cards',
    summary:
      'Brings a custom canvas item kind with its drawings and picker, plus a DRB resource kind.',
    client: {
      members: [
        {
          point: 'canvas.element',
          key: 'canvas-drb-cards.card',
          title: '画布上的卡片',
          module: 'canvas-ui.js',
          export: 'element',
        },
        {
          point: 'canvas.picker',
          key: 'canvas-drb-cards.card',
          title: '挑一张卡片',
          module: 'canvas-ui.js',
          export: 'picker',
        },
        {
          point: 'canvas.app-render',
          key: 'cards',
          title: '卡片应用的画法',
          module: 'canvas-ui.js',
          export: 'appRender',
        },
        {
          point: 'canvas.intake',
          key: 'files',
          title: '拖文件进来',
          module: 'canvas-ui.js',
          export: 'intake',
        },
      ],
    },
    server: {
      members: [
        {
          point: 'canvas.kinds',
          key: 'canvas-drb-cards.card',
          title: '卡片这一种',
          module: 'kinds.js',
          export: 'canvasKind',
        },
        {
          point: 'drb.resources',
          key: 'canvas-drb-cards.board',
          title: '卡片板',
          module: 'kinds.js',
          export: 'drbKind',
        },
      ],
    },
  },
  null,
  2,
)

const KINDS_JS = [
  'export function canvasKind() {',
  '  return {',
  '    name: "canvas-drb-cards.card",',
  '    label: "Card",',
  '    summary: "A card placed on the canvas.",',
  '    reference: "card-<id>",',
  '    admit: async ({ ref }) => (ref.startsWith("card-") ? { kind: "admitted" } : { kind: "refused" }),',
  '  }',
  '}',
  '',
  'export function drbKind() {',
  '  return {',
  '    title: "Card board",',
  '    reference: \'a board by id: {"kind":"canvas-drb-cards.board","identity":"board-1"}\',',
  '    resolve: async ref => ({ state: "found", title: ref.identity, describe: "a board of cards" }),',
  '    availability: async () => ({ state: "ready" }),',
  '    operations: async () => ({ state: "unsupported", reason: "read on the canvas" }),',
  '    changes: async () => ({ state: "query-only", how: "open the board" }),',
  '    contributes: async () => ({ roots: [], layer: [] }),',
  '    settle: async () => ({ state: "done" }),',
  '  }',
  '}',
].join('\n')

const CANVAS_UI_JS = [
  'export const element = ({ React }) => ({ subject }) =>',
  '  React.createElement("article", null, subject.reference.ref)',
  'export const picker = ({ React }) => ({ subject }) =>',
  '  React.createElement("button", { type: "button", onClick: () => subject.pick({ kind: "canvas-drb-cards.card", ref: "card-1" }) }, subject.query || "card-1")',
  'export const appRender = ({ React }) => ({ subject }) =>',
  '  React.createElement("h3", null, subject.name)',
  'export const intake = ({ React }) => ({ subject }) =>',
  '  React.createElement("p", null, String(subject.files.length) + " files")',
].join('\n')

export const canvasDrbCardsExemplar = exemplarEntry('canvas-drb-cards', 'canvas', {
  title: 'Canvas item kind + DRB resource kind',
  summary:
    'Registers a custom canvas kind with admission and client drawings (element, picker, app-render, intake), alongside a DRB resource kind.',
  files: {
    'plugin.json': MANIFEST,
    'kinds.js': KINDS_JS,
    'canvas-ui.js': CANVAS_UI_JS,
  },
})
