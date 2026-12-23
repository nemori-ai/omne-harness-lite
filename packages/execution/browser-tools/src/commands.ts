import type { Command, Field } from '@omne-harness/tool-definitions/authoring'

type Data = Readonly<{ kind: 'data'; external: boolean; schema: object }>
const CLOSED = { kind: 'closed' } as const
const integer = { type: 'integer' }
const text = { type: 'string' }
const flag = { type: 'boolean' }

function withHelp(commands: readonly Command[]): readonly Command[] {
  return [
    ...commands,
    {
      name: 'help',
      readOnly: true,
      summary: 'Show the full usage of one command, or list the commands and the rules.',
      program: CLOSED,
      fields: [
        {
          name: 'name',
          kind: 'string',
          choices: commands.map(command => command.name),
          description: 'The command to explain. Omit to list all commands and the rules.',
        },
      ],
    },
  ]
}

const TAB_FIELD: Field = {
  name: 'tab',
  kind: 'string',
  required: true,
  description: 'A tab of this session, as open or tabs gives it.',
}

const STEP_SCHEMA = {
  type: 'object',
  required: ['do'],
  properties: {
    do: {
      type: 'string',
      enum: ['click', 'hover', 'fill', 'select', 'press', 'wait', 'scroll'],
    },
    on: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        role: { type: 'string' },
        name: { type: 'string' },
        x: { type: 'integer', minimum: 0 },
        y: { type: 'integer', minimum: 0 },
      },
    },
    text: { type: 'string' },
    option: { type: 'string' },
    key: { type: 'string' },
    direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'] },
  },
}
const browserData = (required: readonly string[], properties: object): Data => ({
  kind: 'data',
  external: true,
  schema: { type: 'object', required, properties },
})
const BROWSER_ITEM_SCHEMA = {
  type: 'object',
  required: ['ref', 'role', 'name', 'states'],
  properties: {
    ref: text,
    role: text,
    name: text,
    states: { type: 'array', items: text },
  },
}
const BROWSER_VIEWPORT_SCHEMA = {
  anyOf: [
    {
      type: 'object',
      required: ['y', 'height', 'totalHeight'],
      properties: { y: integer, height: integer, totalHeight: integer },
    },
    { type: 'null' },
  ],
}
const BROWSER_EVENTS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    required: ['kind'],
    properties: { kind: text, url: text, message: text, permission: text },
  },
}
const BROWSER_NODE_SCHEMA = {
  type: 'object',
  required: ['ref', 'role', 'name', 'value', 'states', 'depth'],
  properties: {
    ref: { type: ['string', 'null'] },
    role: text,
    name: text,
    value: { type: ['string', 'null'] },
    states: { type: 'array', items: text },
    depth: integer,
  },
}
export const browserCommands: readonly Command[] = withHelp([
  {
    name: 'open',
    summary: 'Open url or go back/forward/reload; returns page outline.',
    program: browserData(['tab', 'url', 'title', 'outline', 'more', 'viewport', 'events'], {
      tab: text,
      url: text,
      title: text,
      outline: { type: 'array', items: BROWSER_ITEM_SCHEMA },
      more: integer,
      challenge: { type: ['string', 'null'] },
      stopped: flag,
      viewport: BROWSER_VIEWPORT_SCHEMA,
      events: BROWSER_EVENTS_SCHEMA,
    }),
    fields: [
      { name: 'url', kind: 'string', description: 'An http or https address. Give url or go.' },
      {
        name: 'go',
        kind: 'string',
        choices: ['back', 'forward', 'reload'],
        description: 'Move a tab in its history instead of opening an address; needs tab.',
      },
      { name: 'tab', kind: 'string', description: 'The tab to open it in. Omit for a new tab.' },
    ],
  },
  {
    name: 'find',
    readOnly: true,
    summary: 'Find elements by name words (optional role); returns refs.',
    program: browserData(['tab', 'items', 'more'], {
      tab: text,
      items: { type: 'array', items: BROWSER_ITEM_SCHEMA },
      more: integer,
    }),
    fields: [
      TAB_FIELD,
      {
        name: 'query',
        kind: 'string',
        required: true,
        description: 'Words the accessible name contains, any case.',
      },
      {
        name: 'role',
        kind: 'string',
        description:
          'Only elements of this role, as the outline names roles: button, link, textbox, combobox, checkbox, heading…',
      },
    ],
  },
  {
    name: 'read',
    readOnly: true,
    summary: 'Read text or structure (with ref= on controls) via cursor:"str".',
    program: browserData(['tab', 'what', 'content', 'cursor'], {
      tab: text,
      what: text,
      content: text,
      cursor: { type: ['string', 'null'] },
      nodes: { type: 'array', items: BROWSER_NODE_SCHEMA },
    }),
    fields: [
      TAB_FIELD,
      {
        name: 'what',
        kind: 'string',
        choices: ['text', 'structure'],
        description: 'text (the default) or structure: roles, names and values, indented.',
      },
      {
        name: 'scope',
        kind: 'string',
        description: 'A reference: read only that element and what it holds.',
      },
      {
        name: 'cursor',
        kind: 'string',
        description: 'Where the next part starts, as the previous part gave it.',
      },
      {
        name: 'limit',
        kind: 'positive',
        description:
          'Characters to read at most. The default is 12000; a larger value stops at the server maximum.',
      },
    ],
  },
  {
    name: 'act',
    summary:
      'Run 1-20 steps: {do:"click"|"hover",on}, {do:"fill",on,text:"str"}, {do:"select",on,option:"str"}, {do:"press",key}, {do:"wait",text}, {do:"scroll",direction:"down"|"up"|"top"|"bottom",on?}; on:{ref}|{role,name}|{x,y}. Batch to nav/irreversible.',
    program: browserData(
      [
        'tab',
        'url',
        'title',
        'done',
        'appeared',
        'gone',
        'unchanged',
        'viewport',
        'textChanges',
        'events',
      ],
      {
        tab: text,
        url: text,
        title: text,
        done: flag,
        appeared: { type: 'array', items: BROWSER_ITEM_SCHEMA },
        gone: integer,
        unchanged: flag,
        canvas: flag,
        stopped: flag,
        challenge: { type: ['string', 'null'] },
        viewport: BROWSER_VIEWPORT_SCHEMA,
        textChanges: { type: 'array', items: text },
        events: BROWSER_EVENTS_SCHEMA,
      },
    ),
    fields: [
      TAB_FIELD,
      {
        name: 'steps',
        kind: 'steps',
        step: STEP_SCHEMA,
        required: true,
        description:
          'A list of steps: {do:"click"|"hover",on}, {do:"fill",on,text}, {do:"select",on,option}, {do:"press",key}, {do:"wait",text} or {do:"scroll",direction:"up"|"down"|"top"|"bottom",on?}; on is {ref}, {role,name}, or {x,y} (pixel of last whole-page shot, first step only).',
      },
    ],
  },
  {
    name: 'shot',
    readOnly: true,
    summary: 'Capture a screenshot of the page or one element.',
    program: CLOSED,
    fields: [
      TAB_FIELD,
      { name: 'scope', kind: 'string', description: 'A reference: take only that element.' },
    ],
  },
  {
    name: 'tabs',
    summary: 'List session tabs (closing close first if given).',
    program: browserData(['tabs'], {
      tabs: {
        type: 'array',
        items: {
          type: 'object',
          required: ['tab', 'url', 'title', 'holder', 'locked'],
          properties: {
            tab: text,
            url: text,
            title: text,
            holder: { enum: ['agent', 'person'] },
            locked: flag,
          },
        },
      },
    }),
    fields: [{ name: 'close', kind: 'string', description: 'A tab to close first.' }],
  },
  {
    name: 'handoff',
    summary: 'Give tab to the person for human-only checks and wait for their reply.',
    program: CLOSED,
    fields: [
      { name: 'tab', kind: 'string', required: true, description: 'The tab to give.' },
      {
        name: 'reason',
        kind: 'string',
        required: true,
        description: 'What the person should do on the page, in one sentence.',
      },
    ],
  },
  {
    name: 'signin',
    summary: 'Sign in using remembered credentials or a secret form card.',
    program: CLOSED,
    fields: [
      { name: 'tab', kind: 'string', required: true, description: 'The tab to sign in on.' },
    ],
  },
])
