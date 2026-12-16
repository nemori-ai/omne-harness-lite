import type { Contract, DeclaredShape, Entry, Scope } from '@omne-harness/dynamis'
import { GRANTS_ITSELF } from './closed.ts'
import {
  KEYMAP_POINT,
  LAYOUT_POINT,
  PHRASE_POINT,
  STYLE_POINT,
  TOKENS_POINT,
  keymapContract,
  layoutContract,
  ordered,
  phraseContract,
  styleContract,
  tokensContract,
  type SidebarSide,
} from './change.ts'

export const GUEST_FORMS_POINT = 'plugin.guest-forms'
export const PORTS_POINT = 'plugin.ports'
export const HANDED_POINT = 'plugin.handed'

export type ClientHandedPiece = Readonly<{
  value: unknown
  kind: 'part' | 'function' | 'value' | 'type' | 'object'
  says: string
}>

/** One port this tree lends: `make` answers what a plugin that names it is handed, `tells` what each method takes and answers, and `unmake` ends what was made when that plugin is no longer loaded. */
export type ClientPortMethod = Readonly<{
  takes: DeclaredShape
  answers: string
  says?: string
}>

export type ClientPort = Readonly<{
  make: () => unknown
  methods: Readonly<Record<string, ClientPortMethod>>
  unmake?: (made: unknown) => void
}>

const lent = (
  name: string,
  key: string,
  fields: Readonly<Record<string, 'function' | 'object'>>,
  summary: string,
  title: string,
  said: Readonly<{ shape: DeclaredShape; trial: string; example: string }>,
): Contract => ({
  name,
  title,
  tree: 'client',
  arity: 'keyed-one',
  keyFrom: null,
  key,
  gives: 'nothing',
  item: { kind: 'pure', fields, shape: said.shape },
  trial: said.trial,
  example: said.example,
  resolve: 'conflict',
  binding: 'build',
  onError: 'what is not there is not lent',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  scopes: GRANTS_ITSELF,
  summary,
})

export const pluginContracts: readonly Contract[] = [
  lent(
    PORTS_POINT,
    'the name of a port, as a plugin writes it in needs',
    { make: 'function', methods: 'object' },
    'The ports this tree lends to the code of plugins. A plugin names the ones it uses in needs.',
    '借给 Plugin 的口',
    {
      shape: {
        kind: 'object',
        says: 'one port this tree lends',
        fields: {
          make: {
            shape: { kind: 'function', takes: [], gives: { kind: 'json' } },
            says: 'answers what a plugin that names this port is handed',
          },
          methods: {
            shape: {
              kind: 'record',
              value: {
                kind: 'object',
                fields: {
                  takes: { shape: { kind: 'json' }, says: 'the shape of what the method is given' },
                  answers: { shape: { kind: 'text' }, says: 'what it answers' },
                  says: { shape: { kind: 'text' }, optional: true },
                },
              },
            },
            says: 'what each method takes and answers, by its name',
          },
          unmake: {
            shape: {
              kind: 'function',
              takes: [{ name: 'made', shape: { kind: 'json' } }],
              gives: { kind: 'null' },
            },
            optional: true,
            says: 'ends what make made, once that plugin is no longer loaded',
          },
        },
      },
      trial:
        'Lend one, then load a plugin that names it in needs: its code is handed what make answered.',
      example: [
        'export const port = () => ({ make: () => ({ now: () => Date.now() }),',
        "  methods: { now: { takes: { kind: 'object', fields: {} }, answers: 'the time now' } } })",
      ].join('\n'),
    },
  ),
  lent(
    GUEST_FORMS_POINT,
    'the name of the point whose items its host makes from what a member gives',
    { form: 'function' },
    'How the host of a point makes one item of it from what a member of a plugin gives: data or what the code gave.',
    'Plugin 的专门写法',
    {
      shape: {
        kind: 'object',
        says: 'how one point takes what a member of a plugin gives',
        fields: {
          form: {
            shape: {
              kind: 'function',
              takes: [
                { name: 'given', shape: { kind: 'json' } },
                { name: 'context', shape: { kind: 'json' } },
              ],
              gives: { kind: 'json' },
            },
            says: 'makes one item of that point from what the member gave',
          },
          takes: { shape: { kind: 'json' }, says: 'the shape of what the author writes' },
        },
      },
      trial:
        'Put one, then publish a plugin with a member on that point: what it writes becomes an item by this.',
      example: [
        'export const form = () => ({ form: given => ({ value: given }),',
        "  takes: { kind: 'json' }, example: '{}', trial: 'Publish it and look.' })",
      ].join('\n'),
    },
  ),
  lent(
    HANDED_POINT,
    'the name under which the piece is handed to client plugin code, such as ui.Meter or lateKit',
    {},
    'Additional components, functions or objects first-party modules hand to the code of client plugins, each with its kind and declaration.',
    '交给界面 Plugin 代码的件',
    {
      shape: {
        kind: 'object',
        says: 'one piece handed to client plugin code with its declaration',
        fields: {
          value: {
            shape: { kind: 'opaque', name: 'piece', says: 'the component, function or object' },
            says: 'what client plugin code receives under this name',
          },
          kind: {
            shape: {
              kind: 'literal',
              values: ['part', 'function', 'value', 'type', 'object'],
            },
            says: 'the kind of this handed entry',
          },
          says: { shape: { kind: 'text' }, says: 'its type signature or props declaration' },
        },
      },
      trial:
        'Put one on plugin.handed, then OmneExtensionPoints show <name> prints its kind and declaration.',
      example: [
        'shell.putItem({ point: HANDED_POINT, key: "ui.Meter" }, {',
        '  value: Meter, kind: "part", says: "function Meter({ reading }): ReactElement" })',
      ].join('\n'),
    },
  ),
]

export type GuestFormContext = Readonly<{ key: string; files?: string }>

export type ClientGuestForm = Readonly<{
  form: (given: unknown, context: GuestFormContext) => object
  /** What the author writes, checked before `form` is called: a misfit names the place, not a sentence. */
  takes: DeclaredShape
  example: string
  trial: string
}>

const isEntries = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function recordUnder(field: string, refusal: string): ClientGuestForm['form'] {
  return (given, { files }) => {
    if (!isEntries(given)) throw new Error(refusal)
    return { [field]: given, ...(files !== undefined && { files }) }
  }
}

export const shellGuestForms: Readonly<Record<string, ClientGuestForm>> = {
  [TOKENS_POINT]: {
    form: recordUnder('tokens', 'the data is not a record of names and values'),
    takes: { kind: 'record', value: { kind: 'text' }, says: 'token names and their values' },
    example: tokensContract.example ?? '',
    trial: 'Publish it, then open the app: the part it names is drawn with your values.',
  },
  [STYLE_POINT]: {
    form: recordUnder('style', 'the data is not a record of states and declarations'),
    takes: {
      kind: 'record',
      key: {
        kind: 'literal',
        values: ['base', 'hover', 'focus-visible', 'active', 'selected', 'open', 'disabled'],
        says: 'state: base or hover, focus-visible, active, selected, open, disabled (no pseudo-elements)',
      },
      value: { kind: 'record', value: { kind: 'text' } },
      says: 'states (base, hover, focus-visible, active, selected, open, disabled) and their CSS declarations',
    },
    example: styleContract.example ?? '',
    trial: 'Publish it, then open where the part is drawn: your rules are the ones that apply.',
  },
  [LAYOUT_POINT]: {
    form: given => {
      if (Array.isArray(given)) return { order: given }
      if (isEntries(given) && typeof given['side'] === 'string')
        return { side: given['side'] as SidebarSide }
      throw new Error(
        'the data is not a list of page ids (shell.pages) nor {"side":"start"|"end"} (shell.sidebar)',
      )
    },
    takes: {
      kind: 'one-of',
      says: 'under shell.pages the ids of the pages, first ones first; under shell.sidebar {"side":"end"}',
      shapes: [
        { kind: 'array', item: { kind: 'text' } },
        {
          kind: 'object',
          fields: { side: { shape: { kind: 'literal', values: ['start', 'end'] } } },
        },
      ],
    },
    example: layoutContract.example ?? '',
    trial: 'Publish it for a place, then open the app: the items there follow the order you wrote.',
  },
  [KEYMAP_POINT]: {
    form: given => {
      if (!isEntries(given) || typeof given['keys'] !== 'string')
        throw new Error('the data is not a record of keys, as {"keys":"Mod+Shift+U"}')
      return { keys: given['keys'] }
    },
    takes: {
      kind: 'object',
      says: 'the keys of the action this one names',
      fields: { keys: { shape: { kind: 'text' }, says: 'the chord, as a person writes it' } },
    },
    example: keymapContract.example ?? '',
    trial: 'Publish it, then press those keys: the action it names runs.',
  },
  [PHRASE_POINT]: {
    form: given => {
      if (!isEntries(given)) throw new Error('the data is not a record of a label and words')
      return given
    },
    takes: {
      kind: 'object',
      says: 'the label of a button and the words it sends',
      fields: {
        label: { shape: { kind: 'text' } },
        words: { shape: { kind: 'text' } },
        order: { shape: { kind: 'integer' }, optional: true },
      },
    },
    example: phraseContract.example ?? '',
    trial: 'Publish it, then open the place where you say things: it is offered there.',
  },
}

export function itemEntry(
  spot: Readonly<{ point: string; key: string; id?: string; rank?: number }>,
  item: object,
  scope: Scope,
  by: string | undefined,
): Entry {
  const { point, key, id = '', rank = 0 } = spot
  const digest = by ?? JSON.stringify(ordered(item))
  return { point, key, id, scope, rank, digest, item }
}
