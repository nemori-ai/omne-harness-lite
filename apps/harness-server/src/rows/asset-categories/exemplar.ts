import { exemplarEntry } from '../plugin-server/exemplar-entry.ts'

const MANIFEST = JSON.stringify(
  {
    schema: 1,
    name: 'asset-studio',
    summary:
      'Registers a custom asset category on the server and its category header, page, create form, holding detail, setting control and usage views on the client.',
    client: {
      members: [
        {
          point: 'assets.category',
          key: 'glossary',
          id: 'glossary-banner',
          rank: 50,
          module: 'views.js',
          export: 'banner',
        },
        {
          point: 'assets.category-page',
          key: '',
          id: 'glossary',
          rank: 50,
          module: 'views.js',
          export: 'categoryPage',
        },
        {
          point: 'assets.create-form',
          key: 'glossary',
          id: 'glossary-form',
          rank: 50,
          module: 'views.js',
          export: 'createForm',
        },
        {
          point: 'assets.holding',
          key: 'glossary',
          id: 'glossary-detail',
          rank: 50,
          module: 'views.js',
          export: 'holdingDetail',
        },
        {
          point: 'assets.control',
          key: 'glossary-term',
          module: 'views.js',
          export: 'control',
        },
        {
          point: 'usage.presentation',
          key: 'model',
          id: 'studio-usage',
          rank: 50,
          module: 'views.js',
          export: 'usagePresentation',
        },
        {
          point: 'usage.widget',
          key: 'model',
          id: 'studio-usage-widget',
          rank: 50,
          module: 'views.js',
          export: 'usageWidget',
        },
      ],
    },
    server: {
      members: [
        {
          point: 'dynamis.points',
          key: 'asset-studio.glossaries',
          data: {
            name: 'asset-studio.glossaries',
            title: '术语表条目',
            tree: 'server',
            arity: 'keyed-one',
            keyFrom: null,
            key: 'glossary entry name',
            gives: 'nothing: an item is data',
            item: {
              kind: 'data',
              fields: { term: 'string' },
              shape: { kind: 'object', fields: { term: { shape: { kind: 'text' } } } },
            },
            trial: 'Create a glossary asset and list it.',
            example: '{"point":"asset-studio.glossaries","key":"core","data":{"term":"Core"}}',
            resolve: 'most-specific',
            binding: 'run',
            onError: 'an invalid entry does not count',
            version: 1,
            revision: 1,
            keys: 'private',
            conformance: null,
            summary: 'Holdings of the glossary category.',
          },
        },
        {
          point: 'assets.categories',
          key: 'glossary',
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
  '    category: "glossary",',
  '    point: "asset-studio.glossaries",',
  '    contract: {',
  '      category: "glossary",',
  '      schema: { kind: "object", entries: [{ key: "type", value: { kind: "string", value: "string" } }] },',
  '      judge: body => (body?.kind === "string" ? { ok: true } : { ok: false, rejected: "a glossary term is text" }),',
  '      deriveDeclarations: () => ({ entries: [] }),',
  '      references: () => [],',
  '    },',
  '    display: { title: "术语", summary: "A glossary term of this tenant." },',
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
  'export const banner = attached("glossary-banner", "assets.category:glossary")',
  'export const categoryPage = attached("glossary", "assets.category-page")',
  'export const createForm = attached("glossary-form", "assets.create-form:glossary")',
  'export const holdingDetail = attached("glossary-detail", "assets.holding:glossary")',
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
    'Declares a custom asset category on assets.categories with its backing point, plus client views for category banner, page, create form, holding detail, setting control and usage.',
  files: {
    'plugin.json': MANIFEST,
    'category.js': CATEGORY_JS,
    'views.js': VIEWS_JS,
  },
})
