import { exemplarEntry } from '../plugin-server/exemplar-entry.ts'

const MANIFEST = JSON.stringify(
  {
    schema: 1,
    name: 'asset-studio',
    summary:
      'Registers a custom asset category on the server and its category header, page, create form, holding detail, setting control, a personal setting and usage views on the client.',
    client: {
      members: [
        {
          point: 'assets.category',
          key: 'snippet',
          id: 'snippet-banner',
          title: '片段顶上的一句',
          rank: 50,
          module: 'views.js',
          export: 'banner',
        },
        {
          point: 'assets.category-page',
          key: '',
          id: 'snippet',
          title: '片段的整页',
          rank: 50,
          module: 'views.js',
          export: 'categoryPage',
        },
        {
          point: 'assets.personal-settings',
          key: '',
          id: 'studio-mine',
          title: '只管自己的一项',
          rank: 50,
          module: 'views.js',
          export: 'mine',
        },
        {
          point: 'assets.create-form',
          key: 'snippet',
          id: 'snippet-form',
          title: '新建片段',
          rank: 50,
          module: 'views.js',
          export: 'createForm',
        },
        {
          point: 'assets.holding',
          key: 'snippet',
          id: 'snippet-detail',
          title: '片段的详情',
          rank: 50,
          module: 'views.js',
          export: 'holdingDetail',
        },
        {
          point: 'assets.control',
          key: 'snippet-text',
          title: '片段的输入框',
          module: 'views.js',
          export: 'control',
        },
        {
          point: 'usage.presentation',
          key: 'model',
          id: 'studio-usage',
          title: '用量的画法',
          rank: 50,
          module: 'views.js',
          export: 'usagePresentation',
        },
        {
          point: 'usage.widget',
          key: 'model',
          id: 'studio-usage-widget',
          title: '用量小组件',
          rank: 50,
          module: 'views.js',
          export: 'usageWidget',
        },
      ],
    },
    server: {
      members: [
        {
          point: 'assets.categories',
          key: 'snippet',
          title: '片段这一类',
          module: 'category.js',
          export: 'category',
        },
      ],
    },
  },
  null,
  2,
)

const CATEGORY_JS = [
  'export function category() {',
  '  return {',
  '    category: "snippet",',
  '    point: "asset-studio.snippets",',
  '    contract: {',
  '      category: "snippet",',
  '      schema: { kind: "object", entries: [{ key: "type", value: { kind: "string", value: "string" } }] },',
  '      judge: body => (body?.kind === "string" ? { ok: true } : { ok: false, rejected: "a snippet is text" }),',
  '      deriveDeclarations: () => ({ entries: [] }),',
  '      references: () => [],',
  '    },',
  '    display: { title: "片段", summary: "A text snippet of this tenant." },',
  '  }',
  '}',
].join('\n')

const VIEWS_JS = [
  'const attached = (id, anchor) => ({ React }) => ({',
  '  id,',
  '  order: 50,',
  '  anchor,',
  '  render: () => React.createElement("div", null, id),',
  '})',
  'export const banner = attached("snippet-banner", "assets.category:snippet")',
  'export const categoryPage = attached("snippet", "assets.category-page")',
  'export const mine = attached("studio-mine", "assets.personal-settings")',
  'export const createForm = attached("snippet-form", "assets.create-form:snippet")',
  'export const holdingDetail = attached("snippet-detail", "assets.holding:snippet")',
  'export const usagePresentation = attached("studio-usage", "usage.presentation:model")',
  'export const usageWidget = attached("studio-usage-widget", "usage.widget:model")',
  'export const control = ({ React }) => ({ subject }) =>',
  '  React.createElement("input", {',
  '    type: "text",',
  '    value: subject.value?.kind === "string" ? subject.value.value : "",',
  '    disabled: subject.disabled,',
  '    onChange: e => subject.change({ kind: "string", value: e.target.value }),',
  '  })',
].join('\n')

export const assetStudioExemplar = exemplarEntry('asset-studio', 'asset-categories', {
  title: 'Custom asset category + asset & usage UI views',
  summary:
    'Declares a custom asset category on assets.categories with its backing point, plus client views for category banner, page, create form, holding detail, setting control, a personal setting and usage.',
  files: {
    'plugin.json': MANIFEST,
    'category.js': CATEGORY_JS,
    'views.js': VIEWS_JS,
  },
})
