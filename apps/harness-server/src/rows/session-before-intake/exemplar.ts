import { exemplarEntry } from '../plugin-server/exemplar-entry.ts'

const MANIFEST = JSON.stringify(
  {
    schema: 1,
    name: 'session-relay',
    summary:
      'Queues inputs into a session from a protocol through the sessions port, screens incoming messages, and customizes conversation views.',
    client: {
      members: [
        {
          point: 'session.tool-call',
          key: 'TodoItems',
          title: '待办卡片',
          module: 'views.js',
          export: 'todoCard',
        },
        {
          point: 'session.block-render',
          key: 'image',
          title: '图片的画法',
          module: 'views.js',
          export: 'imageBlock',
        },
        {
          point: 'session.side',
          key: '',
          id: 'relay-side',
          title: '转述侧栏',
          rank: 50,
          module: 'views.js',
          export: 'side',
        },
        {
          point: 'session.agent-side',
          key: 'my-agent',
          id: 'relay-agent-side',
          title: '某个 agent 的转述侧栏',
          rank: 50,
          module: 'views.js',
          export: 'agentSide',
        },
        {
          point: 'session.dock',
          key: '',
          id: 'relay-dock',
          title: '转述条',
          rank: 50,
          module: 'views.js',
          export: 'dock',
        },
        {
          point: 'session.status',
          key: '',
          id: 'relay-status',
          title: '转述状态',
          rank: 50,
          module: 'views.js',
          export: 'status',
        },
        {
          point: 'session.verbs',
          key: '',
          id: 'relay-verb',
          title: '转述的动作',
          rank: 50,
          module: 'views.js',
          export: 'verb',
        },
        {
          point: 'session.new-choices',
          key: '',
          id: 'relay-next',
          title: '下一个会话的转述',
          rank: 50,
          module: 'views.js',
          export: 'next',
        },
        {
          point: 'session.call-detail',
          key: '',
          id: 'relay-call-detail',
          title: '调用的转述详情',
          rank: 50,
          module: 'views.js',
          export: 'callDetail',
        },
        {
          point: 'session.composer-attachments',
          key: '',
          id: 'relay-attach',
          title: '转述附件',
          rank: 50,
          module: 'views.js',
          export: 'attachments',
        },
        {
          point: 'session.run-failure',
          key: '',
          id: 'relay-failure',
          title: '没跑成时的说明',
          rank: 50,
          module: 'views.js',
          export: 'runFailure',
        },
      ],
    },
    server: {
      needs: ['sessions'],
      members: [
        {
          point: 'session.input-sources',
          key: 'session-relay.note',
          title: '转述的话',
          data: {
            name: 'session-relay.note',
            label: 'Relay note',
            accepts: { subject: 'member' },
            wake: 'as-requested',
          },
        },
        {
          point: 'session.before-intake',
          key: 'session-relay.pass',
          title: '收话之前看一眼',
          module: 'server.js',
          export: 'beforeIntake',
        },
        {
          point: 'access.protocols',
          key: 'session-relay/v1',
          title: '转述的读写',
          module: 'server.js',
          export: 'protocol',
        },
      ],
    },
  },
  null,
  2,
)

const SERVER_JS = [
  'export function beforeIntake() {',
  '  return { name: "session-relay.pass", run: async () => ({ kind: "pass" }) }',
  '}',
  '',
  'export function protocol() {',
  '  return {',
  '    contract: {',
  '      name: "session-relay",',
  '      major: 1,',
  '      operations: {',
  '        leave: {',
  '          effect: "commit",',
  '          limit: "input",',
  '          body: {',
  '            kind: "object",',
  '            fields: {',
  '              session: { rule: { kind: "text" } },',
  '              text: { rule: { kind: "text" } },',
  '              wake: { rule: { kind: "boolean" }, optional: true },',
  '            },',
  '          },',
  '          result: { kind: "object", fields: { input: { rule: { kind: "text" } } } },',
  '        },',
  '      },',
  '    },',
  '    handlers: {',
  '      async leave(body, { ports }) {',
  '        const sent = await ports.sessions.send({',
  '          source: "session-relay.note",',
  '          session: body.session,',
  '          text: body.text,',
  '          wake: body.wake ?? false,',
  '          request: "relay-" + Date.now(),',
  '        })',
  '        return sent.outcome === "done"',
  '          ? { outcome: "succeeded", body: { input: sent.value.input } }',
  '          : { outcome: "denied" }',
  '      },',
  '    },',
  '  }',
  '}',
].join('\n')

const VIEWS_JS = [
  'export const todoCard = ({ React }) => ({ subject }) =>',
  '  React.createElement("details", null,',
  '    React.createElement("summary", null, subject.name + " (" + subject.state + ")"),',
  '    React.createElement("pre", null, String(subject.result ?? "")))',
  'export const imageBlock = ({ React }) => ({ subject, generic }) =>',
  '  React.createElement("figure", null, generic(), React.createElement("figcaption", null, subject.block))',
  'const attached = (id, anchor) => ({ React }) => ({',
  '  id,',
  '  order: 50,',
  '  anchor,',
  '  render: () => React.createElement("div", null, id),',
  '})',
  'export const side = attached("relay-side", "session.side")',
  'export const agentSide = attached("relay-agent-side", "session.agent-side:my-agent")',
  'export const dock = attached("relay-dock", "session.dock")',
  'export const status = attached("relay-status", "session.status")',
  'export const verb = attached("relay-verb", "session.verbs")',
  'export const next = attached("relay-next", "session.new-choices")',
  'export const callDetail = attached("relay-call-detail", "session.call-detail")',
  'export const attachments = attached("relay-attach", "session.composer-attachments")',
  'export const runFailure = attached("relay-failure", "session.run-failure")',
].join('\n')

export const sessionRelayExemplar = exemplarEntry('session-relay', 'session-before-intake', {
  title: 'Session input relay + conversation cards & panels',
  summary:
    'Declares a session input source, sends messages into a session through ports.sessions.send, screens intake, and customizes conversation cards and panels.',
  files: {
    'plugin.json': MANIFEST,
    'server.js': SERVER_JS,
    'views.js': VIEWS_JS,
  },
})

const POINTED_MANIFEST = JSON.stringify(
  {
    schema: 1,
    name: 'pointed-notes',
    summary: 'Notes a person can point the agent at, and open from a message.',
    client: {
      members: [
        {
          point: 'session.mention-open',
          key: 'pointed-notes',
          title: '打开便签',
          module: 'open.js',
          export: 'opener',
        },
      ],
    },
    server: {
      members: [
        {
          point: 'session.mention-sources',
          key: 'pointed-notes',
          title: '便签',
          module: 'mentions.js',
          export: 'source',
        },
      ],
    },
  },
  null,
  2,
)

const POINTED_JS = [
  'const NOTES = { "1": "周五之前发版" }',
  '',
  'export const source = () => ({',
  '  title: "便签",',
  '  icon: "note",',
  '  check: async (_given, mention) =>',
  '    mention.identity in NOTES',
  '      ? { kind: "here", version: null, isChanged: false }',
  '      : { kind: "gone" },',
  '  write: async (_given, mention) => "便签 " + JSON.stringify(mention.identity) + "。",',
  '})',
].join('\n')

const POINTED_OPEN_JS = [
  'export const opener = () => ({',
  '  open: async ({ mention }) => {',
  '    if (mention.identity !== "1") return "gone"',
  '    alert("周五之前发版")',
  '    return "opened"',
  '  },',
  '})',
].join('\n')

export const pointedNotesExemplar = exemplarEntry('pointed-notes', 'session-before-intake', {
  title: 'Things a person can point the agent at',
  summary:
    'Adds a kind of thing to point at: looks whether one is there now, writes the line the model reads, and opens it from the conversation.',
  files: {
    'plugin.json': POINTED_MANIFEST,
    'mentions.js': POINTED_JS,
    'open.js': POINTED_OPEN_JS,
  },
})
