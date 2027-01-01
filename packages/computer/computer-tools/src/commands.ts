import { APP_CLASSES } from '@omne-harness/computer-contract'
import type { Command, CommandGates, Field } from '@omne-harness/tool-definitions/authoring'
import { STEP_SCHEMA, stepsOf } from './steps.ts'

const text = { type: 'string' }
const integer = { type: 'integer' }
const CLOSED = { kind: 'closed' } as const
const data = (required: readonly string[], properties: object) =>
  ({ kind: 'data', external: true, schema: { type: 'object', required, properties } }) as const
const ITEM = {
  type: 'object',
  required: ['ref', 'role', 'name', 'value', 'states', 'depth'],
  properties: {
    ref: text,
    role: text,
    name: text,
    value: { type: ['string', 'null'] },
    states: { type: 'array', items: text },
    depth: integer,
  },
}

const REFERENCE = ['storage', 'key', 'mediaType', 'bytes', 'digest']
const IMAGE = {
  type: ['object', 'null'],
  required: ['reference', 'width', 'height'],
  properties: {
    reference: {
      type: 'object',
      required: REFERENCE,
      properties: Object.fromEntries(REFERENCE.map(name => [name, text])),
    },
    width: integer,
    height: integer,
  },
}

const APP: Field = {
  name: 'app',
  kind: 'string',
  required: true,
  description: 'The application: its name, or its app as apps gives it.',
}
const KIND: Field = {
  name: 'kind',
  kind: 'string',
  choices: APP_CLASSES,
  default: 'ordinary',
  description:
    'The kind apps gives it. sensitive: it can change this machine or run commands. web: it opens web addresses.',
}
const WINDOW: Field = {
  name: 'window',
  kind: 'string',
  required: true,
  description: 'A window of this session, as open gives it.',
}
const SCOPE: Field = {
  name: 'scope',
  kind: 'string',
  description: 'The reference of one element, to stay inside it. Omit for the whole window.',
}

const USED: readonly Command[] = [
  {
    name: 'apps',
    readOnly: true,
    summary: 'List applications, their kind and what you may do.',
    program: data(['apps'], {
      apps: {
        type: 'array',
        items: {
          type: 'object',
          required: ['app', 'name', 'kind', 'running', 'standing'],
          properties: {
            app: text,
            name: text,
            kind: text,
            running: { type: 'boolean' },
            standing: text,
          },
        },
      },
    }),
    fields: [],
  },
  {
    name: 'open',
    summary:
      'Take a window of an application, or open a file in it; starts it if needed. Returns an outline.',
    program: data(['window', 'title', 'reading', 'outline', 'more', 'image'], {
      window: text,
      title: text,
      reading: text,
      outline: { type: 'array', items: ITEM },
      more: integer,
      image: IMAGE,
    }),
    fields: [
      APP,
      KIND,
      {
        ...WINDOW,
        required: false,
        description: 'One of several windows, as a refusal lists them.',
      },
      {
        name: 'file',
        kind: 'string',
        description:
          'The whole path of a file to open in it; the window that shows it is the one taken.',
      },
    ],
  },
  {
    name: 'find',
    readOnly: true,
    summary: 'Find elements by words in name or value.',
    program: data(['window', 'items', 'more'], {
      window: text,
      items: { type: 'array', items: ITEM },
      more: integer,
    }),
    fields: [
      APP,
      KIND,
      WINDOW,
      {
        name: 'query',
        kind: 'text',
        required: true,
        description: 'Words to look for, with | between those of which any will do.',
      },
      { name: 'role', kind: 'string', description: 'Only elements of this role.' },
    ],
  },
  {
    name: 'read',
    readOnly: true,
    summary: 'Read text or structure of a window or element.',
    program: data(['window', 'content', 'cursor'], {
      window: text,
      content: text,
      cursor: { type: ['string', 'null'] },
    }),
    fields: [
      APP,
      KIND,
      WINDOW,
      {
        name: 'what',
        kind: 'string',
        choices: ['text', 'structure'],
        default: 'text',
        description: 'What to read.',
      },
      SCOPE,
      { name: 'cursor', kind: 'string', description: 'Where an earlier read stopped, to go on.' },
    ],
  },
  {
    name: 'shot',
    readOnly: true,
    summary: 'Picture of a window or element; region: part of the last one, enlarged.',
    program: data(['window', 'image'], { window: text, image: IMAGE }),
    fields: [
      APP,
      KIND,
      WINDOW,
      SCOPE,
      {
        name: 'region',
        kind: 'region',
        description:
          '{x, y, width, height} in pixels of the last picture. The new picture is the last one then: count [x, y] from its own corner, omne works out where that is in the window.',
      },
    ],
  },
  {
    name: 'act',
    summary:
      '1-20 steps, each {do, …}: click on,times?,held?,seconds? | fill on,text,where?,finish? | press key:"cmd+s",seconds? | pick on,option | set on,to | select on,text? | menu path:["File","Save"],on? | scroll on?,by?,pages?,held? | action on,name | window to | hover on | drag from,to,via? | wait until:appears|gone|still,text?,seconds?. on, from, to: a ref, or words: button "Book"; or [x,y] in the last picture (not pick, set, select, action). show: words to find after.',
    program: data(['window', 'steps', 'stopped', 'shown', 'image'], {
      window: text,
      steps: {
        type: 'array',
        items: {
          type: 'object',
          required: ['end', 'proof', 'why'],
          properties: {
            end: text,
            proof: { type: ['string', 'null'] },
            why: { type: ['string', 'null'] },
          },
        },
      },
      stopped: { type: ['string', 'null'] },
      shown: { type: ['array', 'null'], items: ITEM },
      image: IMAGE,
    }),
    fields: [
      APP,
      KIND,
      WINDOW,
      {
        name: 'steps',
        kind: 'steps',
        step: STEP_SCHEMA,
        read: stepsOf,
        required: true,
        description:
          'Done in order; the first that fails stops the rest. So write down all that you know already in one act: words in on are looked for when the step comes and waited for up to 3 seconds, so a step can name what only the step before brings up; where several elements are called so, it stops and lists them. [x, y] counts pixels from the top left corner of the last picture of the window; use it for what has no ref, and for what was refused or came to nothing by its ref. click: times 2 for a double click, 3 for a whole line; seconds keeps the button down that long, and with press the key, which does not repeat meanwhile; held a list of cmd, shift, option, control; cmd or shift on a row chooses several. fill: where "all" (the default, over what is there) or "end" (after it); finish "leave" (the default, so that the application takes it over), "enter" or "stay". press: key, with what is held before it. pick: option of a pop up button, in full; its menu is not opened. For one in a tool bar that changes the chosen text, use menu. set: to a number for a slider or a stepper, "on" or "off" for a box, a switch or something that unfolds; does nothing when it is so already. select: text inside on, or all of it. menu: a command by its path from the menu bar down, not opened either; with on, by its path in the menu of that button, or in what a right click there brings up; a wrong name answers with what there is. scroll: by down (the default), up, left, right with pages 1-20; with a ref in on alone, until it shows; with [x, y] in on, what lies there, also where only a picture shows it; held cmd or control often makes it larger or smaller. action: another thing an element can do; a wrong name answers with what there is. window: "minimized" or [width, height]. hover: rests your own pointer there, not that of the person, for what shows only under it; it stays until your next step in that window, for a minute at the most. drag: inside the window; via, a list of [x, y] it goes through in one stroke, draws any line. wait: until text appears or is gone, or until nothing in the window moves (still), 10 seconds at most unless you say up to 30; put it between a step that takes effect later and the next, instead of a new act; when it does not come to be, the steps after it are not done.',
      },
      {
        name: 'look',
        kind: 'boolean',
        description:
          'true: a picture of the window afterwards. What changed is told without one, so ask only for what is drawn and not told.',
      },
      {
        name: 'show',
        kind: 'text',
        description:
          'Words, with | between them: afterwards only the elements with one of them are told, with their references, instead of all that changed. Spares a find.',
      },
    ],
  },
  {
    name: 'handoff',
    summary:
      'Give window to the person for what only they can do, as a password. A refused step is none: see its answer.',
    program: CLOSED,
    fields: [
      { ...WINDOW, description: 'A window of this session, to give.' },
      {
        name: 'reason',
        kind: 'string',
        required: true,
        description: 'What the person should do in it, in one sentence, in their language.',
      },
    ],
  },
  {
    name: 'done',
    summary: 'Let go of a window, or all; they stay open.',
    program: data(['released'], { released: integer }),
    fields: [{ ...WINDOW, required: false }],
  },
]

export const computerCommands: readonly Command[] = [
  ...USED,
  {
    name: 'help',
    readOnly: true,
    summary: 'Full usage of one command, or all commands and rules.',
    program: CLOSED,
    fields: [
      {
        name: 'name',
        kind: 'string',
        choices: USED.map(command => command.name),
        description: 'The command to explain.',
      },
    ],
  },
]

const byKind = {
  // The first is the one asked when a call names no kind.
  gates: ['use', 'careful', 'web'],
  select: {
    field: 'kind',
    cases: [
      { value: 'sensitive', gate: 'careful' },
      { value: 'web', gate: 'web' },
    ],
    otherwise: 'use',
  },
}

export const COMPUTER_GATES: CommandGates = {
  gates: [
    { id: 'list', title: '列应用', default: 'auto' },
    { id: 'careful', title: '用敏感的应用', default: 'ask', targeted: true },
    { id: 'web', title: '用能打开网址的应用', default: 'ask', targeted: true },
    { id: 'use', title: '用一个应用', default: 'ask', targeted: true },
  ],
  of: {
    apps: 'list',
    open: byKind,
    find: byKind,
    read: byKind,
    shot: byKind,
    act: byKind,
    handoff: 'list',
    done: 'list',
    help: 'list',
  },
}
