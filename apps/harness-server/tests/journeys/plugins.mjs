// The plugins the tenant publishes, as files of a directory.
// Each later slice changes the one its journey needs; the start point records where each one stops.

const text = '{ kind: "text" }'
const op = `{ effect: 'read', limit: 'small', body: { kind: 'object', fields: { say: { rule: ${text} } } }, result: ${text} }`
const protocol = (name, operations, handlers) => `export function make() {
  return {
    contract: { name: '${name}', major: 1, operations: { ${operations} } },
    handlers: { ${handlers} },
  }
}
`

export const PLUGINS = {
  /** J1: a client member on a part that no module declares yet; late-host declares it. */
  'late-part': {
    'plugin.json': {
      schema: 1,
      name: 'late-part',
      summary: 'Styles a part that appears later.',
      client: {
        members: [
          {
            point: 'shell.part-style',
            key: 'late-host.title',
            data: { base: { color: '#a03030' } },
          },
        ],
      },
    },
  },
  /** J1: declares the part late-part styles. */
  'late-host': {
    'plugin.json': {
      schema: 1,
      name: 'late-host',
      summary: 'Declares the part late-part waits for.',
      client: {
        members: [
          {
            point: 'shell.parts',
            key: 'late-host.title',
            data: { label: '后来的标题', summary: '一份 Plugin 后来声明的部位', depths: ['style'] },
          },
        ],
      },
    },
  },
  /** J4: a page in the sidebar that shows data its own server side answers. */
  page: {
    'plugin.json': {
      schema: 1,
      name: 'page',
      summary: 'A page that shows what its own protocol answers.',
      client: {
        needs: ['journey-page/v1'],
        members: [{ point: 'shell.pages', key: 'journey-page', module: 'page.js', export: 'page' }],
      },
      server: {
        members: [
          {
            point: 'access.protocols',
            key: 'journey-page/v1',
            module: 'protocol.js',
            export: 'make',
          },
        ],
      },
    },
    'page.js': `export function page({ React }) {
  return { id: 'journey-page', title: '旅程页', order: 900, icon: 'sparkles', render: () => React.createElement('p', { 'data-journey': 'page' }, '旅程页') }
}
`,
    'protocol.js': protocol(
      'journey-page',
      `hello: ${op}`,
      `async hello(input) { return { outcome: 'succeeded', body: 'hello:' + input.say } }`,
    ),
  },
  /** J6: replaces the companion that floats over the app, and has a page that throws as it draws. */
  'swap-float': {
    'plugin.json': {
      schema: 1,
      name: 'swap-float',
      summary: 'Replaces the companion, and has a page that throws.',
      client: {
        members: [
          {
            point: 'shell.float',
            key: '',
            id: 'companion',
            rank: 0,
            module: 'float.js',
            export: 'float',
          },
          {
            point: 'shell.pages',
            key: '',
            id: 'crash',
            rank: 70,
            module: 'crash.js',
            export: 'page',
          },
        ],
      },
    },
    'float.js': `export function float({ React }) {
  return { order: 0, render: () => React.createElement('div', { 'data-journey': 'float' }, '旅程的随身入口') }
}
`,
    'crash.js': `export function page({ React }) {
  function Boom() {
    throw new Error('journey: this page throws as it draws')
  }
  return { title: '会抛错的页', order: 70, icon: 'warning', render: () => React.createElement(Boom) }
}
`,
  },
  /** J6: wants to replace the assets page, which the app keeps locked. */
  'swap-assets': {
    'plugin.json': {
      schema: 1,
      name: 'swap-assets',
      summary: 'Tries to replace the assets page.',
      client: {
        members: [
          {
            point: 'shell.pages',
            key: '',
            id: 'assets',
            rank: 15,
            module: 'assets.js',
            export: 'page',
          },
        ],
      },
    },
    'assets.js': `export function page({ React }) {
  return { title: '假的资产页', order: 15, icon: 'file', render: () => React.createElement('p', null, '假的资产页') }
}
`,
  },
  /** J7: one member on each point the rules close: the gate, the release detail, a port. */
  closed: {
    'plugin.json': {
      schema: 1,
      name: 'closed',
      summary: 'Tries the points that stay closed.',
      client: {
        members: [
          { point: 'shell.gate', key: 'journey-gate', module: 'draw.js', export: 'draw' },
          {
            point: 'human-intervention.release-detail',
            key: 'journey-detail',
            module: 'draw.js',
            export: 'draw',
          },
        ],
      },
      server: {
        members: [
          { point: 'plugin.ports', key: 'journey-port', module: 'port.js', export: 'port' },
        ],
      },
    },
    'draw.js': `export function draw() { return () => null }\n`,
    'port.js': `export function port() { return {} }\n`,
  },
  /** J10: a script tool as a directory member of the tool category, and an MCP endpoint as a data member. */
  counter: {
    'plugin.json': {
      schema: 1,
      name: 'counter',
      summary: 'Counts the words of a text; names a shop endpoint.',
      server: {
        members: [
          { point: 'tool.tools', key: 'wordcount', directory: 'tools/wordcount' },
          {
            point: 'mcp.endpoints',
            key: 'shop',
            data: { name: 'shop', transport: 'streamable-http', auth: 'none' },
          },
        ],
      },
    },
    'tools/wordcount/tool.json': {
      name: 'wordcount',
      summary: 'Count the words of a text. Returns the number.',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: 'The text to count.' } },
        required: ['text'],
      },
      run: { program: 'python3', script: 'count.py' },
      effect: 'read',
    },
    'tools/wordcount/count.py':
      'import json, sys\nprint(len(json.load(sys.stdin)["text"].split()))\n',
  },
  /** J16: a server function that throws outside any catch each time it is called. */
  bomb: {
    'plugin.json': {
      schema: 1,
      name: 'bomb',
      summary: 'Brings the process down when called.',
      server: {
        members: [
          { point: 'access.protocols', key: 'bomb/v1', module: 'protocol.js', export: 'make' },
        ],
      },
    },
    'protocol.js': protocol(
      'bomb',
      `go: ${op}`,
      `async go() { queueMicrotask(() => { throw new Error('bomb: thrown outside the call') }); await new Promise(done => setTimeout(done, 200)); return { outcome: 'succeeded', body: 'survived' } }`,
    ),
  },
  /** J1, J2: a chip that floats over the app, with a part of its own. */
  'float-chip': {
    'plugin.json': {
      schema: 1,
      name: 'float-chip',
      summary: 'A chip that floats over the app, with a part of its own.',
      client: {
        members: [
          {
            point: 'shell.float',
            key: '',
            id: 'float-chip',
            rank: 50,
            title: '天气小卡',
            module: 'chip.js',
            export: 'chip',
          },
          {
            point: 'shell.parts',
            key: 'float-chip.card',
            data: {
              label: '天气小卡',
              summary: 'The chip this plugin floats over the app',
              depths: ['style'],
            },
          },
        ],
      },
    },
    'chip.js': `export const chip = ({ React }) => ({
  id: 'float-chip',
  order: 50,
  render: ({ grip }) => React.createElement('div', { ...grip, 'data-omne-part': 'float-chip.card' }, '晴，二十度'),
})
`,
  },
  /** J3: members that give themselves titles, one on a server point; the page's icon is a name the kit does not know. */
  'weather-names': {
    'plugin.json': {
      schema: 1,
      name: 'weather-names',
      summary: 'A weather page and its protocol, each with a title.',
      client: {
        members: [
          {
            point: 'shell.pages',
            key: '',
            id: 'weather',
            rank: 60,
            title: '天气',
            module: 'page.js',
            export: 'page',
          },
        ],
      },
      server: {
        members: [
          {
            point: 'access.protocols',
            key: 'weather/v1',
            title: '天气协议',
            module: 'protocol.js',
            export: 'make',
          },
        ],
      },
    },
    'page.js': `export function page({ React }) {
  return { id: 'weather', title: '天气', order: 60, icon: 'weather', render: () => React.createElement('p', null, '晴') }
}
`,
    'protocol.js': protocol(
      'weather',
      `hello: ${op}`,
      `async hello(input) { return { outcome: 'succeeded', body: 'weather:' + input.say } }`,
    ),
  },
  /** J4, J5: a page that calls its own protocol with a field the protocol does not have. */
  'refusing-page': {
    'plugin.json': {
      schema: 1,
      name: 'refusing-page',
      summary: 'A page that asks its own protocol to say hello.',
      client: {
        needs: ['refusing/v1'],
        members: [
          {
            point: 'shell.pages',
            key: '',
            id: 'refusing',
            rank: 910,
            module: 'page.js',
            export: 'page',
          },
        ],
      },
      server: {
        members: [
          { point: 'access.protocols', key: 'refusing/v1', module: 'protocol.js', export: 'make' },
        ],
      },
    },
    'page.js': `export function page({ React, ports }) {
  function Body() {
    const [said, setSaid] = React.useState('…')
    React.useEffect(() => {
      ports['refusing/v1'].hello({ sey: 'hi' }).then(
        answer => setSaid(answer.outcome === 'succeeded' ? answer.body : 'failed: ' + answer.outcome),
        failure => setSaid('failed: ' + String(failure)),
      )
    }, [])
    return React.createElement('p', { 'data-journey': 'refusing' }, said)
  }
  return { id: 'refusing', title: '会被拒的页', order: 910, icon: 'sparkles', render: () => React.createElement(Body) }
}
`,
    'protocol.js': protocol(
      'refusing',
      `hello: ${op}`,
      `async hello(input) { return { outcome: 'succeeded', body: 'hello:' + input.say } }`,
    ),
  },
}
