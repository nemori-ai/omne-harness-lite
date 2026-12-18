import { exemplarEntry } from '../plugin-server/exemplar-entry.ts'

const MANIFEST = JSON.stringify(
  {
    schema: 1,
    name: 'live-screen-helper',
    summary:
      'Watches a live call and a picked window on the client (ports call and observe) and feeds live intake entries on the server (port intake and live.intake-sources).',
    client: {
      needs: ['call', 'observe', 'live-screen-helper/v1'],
      members: [
        {
          point: 'shell.pages',
          key: '',
          id: 'live-screen-helper',
          title: 'Live screen',
          rank: 75,
          module: 'client.js',
          export: 'page',
        },
      ],
    },
    server: {
      needs: ['intake'],
      members: [
        {
          point: 'live.intake-sources',
          key: 'live-screen-helper.notes',
          module: 'server.js',
          export: 'source',
        },
        {
          point: 'access.protocols',
          key: 'live-screen-helper/v1',
          module: 'server.js',
          export: 'protocol',
        },
      ],
    },
  },
  null,
  2,
)

const CLIENT_JS = [
  'export function page({ React, ui, ports }) {',
  '  const call = ports.call',
  '  const observe = ports.observe',
  '  const helper = ports["live-screen-helper/v1"]',
  '  function ScreenHelper() {',
  '    const [status, setStatus] = React.useState(() => call.read().kind)',
  '    React.useEffect(() => call.subscribe({ listener: () => setStatus(call.read().kind) }), [])',
  '    const pickWindow = async () => {',
  '      const lent = await observe.watch({ why: "Share one window with the live call" })',
  '      if (lent.kind !== "lent") return',
  '      const picked = await observe.settled({ lend: lent.lend })',
  '      const facts = call.read()',
  '      if (picked.kind === "watching" && facts.kind === "in-call") {',
  '        await helper.note({ session: facts.session, text: picked.app + ": " + picked.title })',
  '      }',
  '      await observe.release({ lend: lent.lend })',
  '    }',
  '    return React.createElement(',
  '      ui.PageColumn,',
  '      null,',
  '      React.createElement(ui.PageHeader, { title: "Live screen (" + status + ")" }),',
  '      React.createElement(ui.Button, { onClick: pickWindow }, "Pick window"),',
  '    )',
  '  }',
  '  return { id: "live-screen-helper", title: "Live screen", order: 75, icon: "eye", render: () => React.createElement(ScreenHelper) }',
  '}',
].join('\n')

const SERVER_JS = [
  'export function source() {',
  '  return {',
  '    name: "live-screen-helper.notes",',
  '    label: "Screen notes",',
  '    enabled: false,',
  '    pullEveryMs: 5000,',
  '    pull: async ({ cursor }) => ({ cursor: cursor ?? 0 }),',
  '  }',
  '}',
  '',
  'export function protocol() {',
  '  return {',
  '    contract: {',
  '      name: "live-screen-helper",',
  '      major: 1,',
  '      operations: {',
  '        note: {',
  '          effect: "commit",',
  '          limit: "small",',
  '          body: { kind: "object", fields: { session: { rule: { kind: "text" } }, text: { rule: { kind: "text" } } } },',
  '          result: { kind: "object", fields: { sent: { rule: { kind: "boolean" } } } },',
  '        },',
  '      },',
  '    },',
  '    handlers: {',
  '      async note(body, { ports }) {',
  '        const given = await ports.intake.give({',
  '          source: "live-screen-helper.notes",',
  '          session: body.session,',
  '          entry: { text: body.text },',
  '          request: "screen-" + Date.now(),',
  '        })',
  '        return { outcome: "succeeded", body: { sent: given.outcome === "done" } }',
  '      },',
  '    },',
  '  }',
  '}',
].join('\n')

export const liveScreenHelperExemplar = exemplarEntry('live-screen-helper', 'live', {
  title: 'Live call + window observation + live intake',
  summary:
    'Uses client ports call and observe to pick a window during a call and forwards notes into the call through server port intake and live.intake-sources.',
  files: {
    'plugin.json': MANIFEST,
    'client.js': CLIENT_JS,
    'server.js': SERVER_JS,
  },
})
