import type { Command, Field } from '@omne-harness/tool-definitions/authoring'

const CLOSED = { kind: 'closed' } as const
const text = { type: 'string' }
const each = (...names: readonly string[]) => ({
  type: 'array',
  items: {
    type: 'object',
    required: names,
    properties: Object.fromEntries(names.map(name => [name, text])),
  },
})
/** What a program is given of a count: all of it, where the receipt names the first. */
const COUNTED = {
  kind: 'data',
  external: true,
  schema: {
    type: 'object',
    required: ['version', 'written', 'apart', 'uncounted'],
    properties: {
      version: text,
      written: each('at', 'value'),
      apart: each('at', 'kept', 'counted'),
      uncounted: each('at', 'why'),
    },
  },
} as const
const path = (description: string): Field => ({
  name: 'path',
  kind: 'string',
  required: true,
  description,
})

const COMMANDS: readonly Command[] = [
  {
    name: 'render',
    readOnly: true,
    summary:
      'Show how a Word, Excel or PowerPoint file looks, page by page, and what is measured to be wrong: words out of their box or off the page, words on each other, words hardly to be seen, numbers parted at the end of a line. It also says what is wrong in the file itself, such as a formula without a value.',
    program: CLOSED,
    fields: [
      path('The file to look at.'),
      {
        name: 'pages',
        kind: 'strings',
        description:
          'The pages or slides to show, such as "1" or "3-5". Omit for the first ones. Not for Excel.',
      },
      { name: 'sheet', kind: 'string', description: 'Excel: the one sheet to show. Omit for all.' },
      {
        name: 'range',
        kind: 'string',
        description: 'Excel: the cells to show, such as "A1:F20"; it goes with sheet.',
      },
    ],
  },
  {
    name: 'recalc',
    summary:
      'Count the formulas of an Excel file anew and write their values into it; nothing else in the file changes.',
    program: COUNTED,
    fields: [
      path('The workbook. It is written in place.'),
      {
        name: 'base',
        kind: 'string',
        description:
          'The workbook as it was before the change, by its path. With it, values that hang on the change are written over; without it, only formulas that have no value yet get one.',
      },
    ],
  },
]

export const officeCommands: readonly Command[] = [
  ...COMMANDS,
  {
    name: 'help',
    readOnly: true,
    summary: 'Show the full usage of one command, or list the commands and the rules.',
    program: CLOSED,
    fields: [
      {
        name: 'name',
        kind: 'string',
        choices: COMMANDS.map(({ name }) => name),
        description: 'The command to explain. Omit to list all commands and the rules.',
      },
    ],
  },
]
