import {
  CATALOG,
  ask,
  deployment,
  list,
  type Contract,
  type DeclaredShape,
  type Entry,
  type Instance,
  type Placed,
  type Registry,
  type Scope,
  type Scopes,
} from '@omne-harness/dynamis'
import { NO_TENANT } from './closed.ts'
import { askedSafely } from './keys.ts'
import type { AttachedItem, ItemOf, SlotConflict, SlotName } from './slots.ts'

export const slotPoints = {
  gate: 'shell.gate',
  pages: 'shell.pages',
  sidebar: 'shell.sidebar',
  float: 'shell.float',
  back: 'shell.back',
  say: 'shell.say',
  actions: 'shell.actions',
} as const

const POINT = slotPoints

const FIXED = 'Fixed when the app is built: a plugin cannot add to it while the app runs.'
const OPEN =
  'A plugin adds to it while the app runs, for its tenant; one with the id of an item of the app takes its place.'

const SHARED = {
  tree: 'client',
  keyFrom: null,
  key: 'none',
  item: { kind: 'pure', fields: { render: 'function' } },
  resolve: 'conflict',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
} as const

const text = { kind: 'text' } as const
const whole = { kind: 'integer' } as const

/** What an item put on a point of a view module looks like: the author writes this, and a misfit names the field. */
const ATTACHED_SHAPE = {
  kind: 'object',
  says: 'one item attached to a place a view module shows',
  fields: {
    id: {
      shape: text,
      says: 'this item among the others here (also write id and rank on the member in plugin.json)',
    },
    order: { shape: whole, says: 'where it sits among them, smaller first' },
    label: {
      shape: text,
      optional: true,
      says: 'what a tab is called when the place shows tabs',
    },
    fills: {
      shape: { kind: 'literal', values: [true] },
      optional: true,
      says: 'true when it fills the height of the place and scrolls within',
    },
    anchor: {
      shape: text,
      says: 'the place it attaches to: "<point>" when unkeyed, or "<point>:<key>" when keyed',
    },
    render: {
      shape: {
        kind: 'function',
        takes: [
          {
            name: 'given',
            shape: {
              kind: 'object',
              fields: {
                scope: { shape: text, says: 'the tenant now shown' },
                subject: { shape: { kind: 'json' }, says: 'what the host shows here' },
              },
            },
          },
        ],
        gives: { kind: 'opaque', name: 'an element', says: 'what React draws' },
      },
      says: 'draws this item; what it throws is kept and the item alone shows as unreadable',
    },
  },
} as const

const DRAWING_SHAPE = {
  kind: 'object',
  says: 'one drawing put on a key of this point',
  fields: {
    render: {
      shape: {
        kind: 'function',
        takes: [
          {
            name: 'given',
            shape: {
              kind: 'object',
              fields: {
                scope: { shape: text, says: 'the tenant now shown' },
                subject: { shape: { kind: 'json' }, says: 'what the host shows here' },
                generic: {
                  shape: { kind: 'function', takes: [], gives: { kind: 'json' } },
                  says: 'the drawing the host uses when nothing is put: call it to fall back',
                },
              },
            },
          },
        ],
        gives: { kind: 'opaque', name: 'an element', says: 'what React draws' },
      },
      says: 'draws this key; what it throws falls back to the generic drawing',
    },
    source: {
      optional: true,
      shape: { kind: 'json' },
      says: 'which file of the plugin this drawing came from',
    },
  },
} as const

const copied = (member: string, file: string, code: readonly string[]): string =>
  [member, `${file}:`, ...code].join('\n')

const EXAMPLE = {
  pages: copied(
    '{"point":"shell.pages","key":"","id":"weather","rank":50,"module":"weather-page.js","export":"page"}',
    'weather-page.js',
    [
      "export const page = ({ React }) => ({ id: 'weather', title: 'Weather', order: 50, icon: 'weather',",
      "  render: ({ scope }) => React.createElement('main', null, 'The forecast') })",
    ],
  ),
  sidebar: copied(
    '{"point":"shell.sidebar","key":"","id":"weather-now","rank":50,"module":"weather-side.js","export":"section"}',
    'weather-side.js',
    [
      "export const section = ({ React }) => ({ id: 'weather-now', order: 50,",
      "  render: () => React.createElement('div', null, 'Sunny') })",
    ],
  ),
  float: copied(
    '{"point":"shell.float","key":"","id":"weather-chip","rank":50,"module":"weather-chip.js","export":"chip"}',
    'weather-chip.js',
    [
      "export const chip = ({ React }) => ({ id: 'weather-chip', order: 50,",
      "  render: ({ grip }) => React.createElement('div', grip, 'Sunny') })",
    ],
  ),
  back: copied('{"point":"shell.back","key":"","module":"back.js","export":"back"}', 'back.js', [
    "export const back = ({ React }) => ({ id: 'plain-back',",
    "  render: ({ turn }) => React.createElement('button', { onClick: turn }, 'Turn back') })",
  ]),
  say: copied('{"point":"shell.say","key":"","module":"say.js","export":"say"}', 'say.js', [
    "export const say = () => ({ id: 'nowhere', targets: () => [], current: () => undefined,",
    '  subscribe: () => () => undefined, show: () => undefined,',
    "  say: async () => ({ kind: 'failed', reason: 'this place takes no words yet' }) })",
  ]),
  actions: copied(
    '{"point":"shell.actions","key":"","id":"weather.refresh","rank":50,"module":"refresh.js","export":"refresh"}',
    'refresh.js',
    [
      "export const refresh = () => ({ id: 'weather.refresh', title: 'Refresh the forecast', group: 'weather',",
      "  kind: 'command', order: 50, available: () => true, run: () => undefined })",
    ],
  ),
} as const

/** The six places of the shell itself. The login gate is fixed when the application is built; the others are open. */
const element = { kind: 'opaque', name: 'an element', says: 'what React draws' } as const
const scoped = {
  kind: 'object',
  fields: { scope: { shape: text, says: 'the tenant now shown' } },
} as const
const draws = (says: string) =>
  ({
    shape: { kind: 'function', takes: [{ name: 'given', shape: scoped }], gives: element },
    says,
  }) as const
const named = (says: string) => ({ shape: text, says }) as const
const ranked = (says: string) => ({ shape: whole, says }) as const

const PLACE_SHAPES = {
  gate: {
    kind: 'object',
    says: 'all the shell shows while nobody is signed in',
    fields: {
      id: named('this item among the others here'),
      render: {
        shape: {
          kind: 'function',
          takes: [{ name: 'given', shape: { kind: 'object', fields: {} } }],
          gives: element,
        },
        says: 'draws the gate; it is handed nothing, since there is no tenant yet',
      },
    },
  },
  pages: {
    kind: 'object',
    says: 'one page of the shell',
    fields: {
      id: named('the page among the others; the sidebar and the address use it'),
      title: named('what a person sees it called'),
      order: ranked('where it sits in the sidebar, smaller first'),
      icon: named('a name in the icon set; the rail keeps only this'),
      render: draws('draws the page'),
    },
  },
  sidebar: {
    kind: 'object',
    says: 'one item of the sidebar',
    fields: {
      id: named('this item among the others here'),
      order: ranked('where it sits, smaller first'),
      render: draws('draws the item while the sidebar is open'),
    },
  },
  float: {
    kind: 'object',
    says: 'one thing that floats above the whole app',
    fields: {
      id: named('this item among the others here'),
      order: ranked('where it sits among them, smaller first'),
      render: draws('draws it; it is told where it sits and whether it is being dragged'),
    },
  },
  back: {
    kind: 'object',
    says: 'the other face of the app',
    fields: {
      id: named('this item among the others here'),
      render: {
        shape: {
          kind: 'function',
          takes: [
            {
              name: 'given',
              shape: {
                kind: 'object',
                fields: {
                  scope: { shape: text, optional: true, says: 'the tenant now shown' },
                  turn: {
                    shape: { kind: 'function', takes: [], gives: { kind: 'null' } },
                    says: 'turns the app back to its front face',
                  },
                  home: {
                    shape: { kind: 'function', takes: [], gives: { kind: 'null' } },
                    says: "goes to the front face's home page",
                  },
                  waitingTitle: {
                    shape: text,
                    optional: true,
                    says: 'while something waits for an answer, the title of the page home goes to',
                  },
                },
              },
            },
          ],
          gives: element,
        },
        says: 'draws the back; it is also handed the ways to turn and to go home',
      },
    },
  },
  say: {
    kind: 'object',
    says: 'the one item that takes what a person says to the agent',
    fields: {
      id: named('this item among the others here'),
      targets: {
        shape: {
          kind: 'function',
          takes: [{ name: 'scope', shape: text }],
          gives: { kind: 'json' },
        },
        says: 'whom a person may say it to now; undefined when it cannot be read',
      },
      current: {
        shape: {
          kind: 'function',
          takes: [{ name: 'scope', shape: text }],
          gives: { kind: 'json' },
        },
        says: 'whom it goes to unless the person picks another',
      },
      subscribe: {
        shape: {
          kind: 'function',
          takes: [
            { name: 'listener', shape: { kind: 'function', takes: [], gives: { kind: 'null' } } },
          ],
          gives: { kind: 'function', takes: [], gives: { kind: 'null' } },
        },
        says: 'calls the listener when any of those three may have changed',
      },
      say: {
        shape: {
          kind: 'function',
          takes: [{ name: 'said', shape: { kind: 'json' } }],
          gives: { kind: 'json' },
        },
        says: 'takes what the person said and answers sent, failed or unknown',
      },
      show: {
        shape: {
          kind: 'function',
          takes: [{ name: 'at', shape: { kind: 'json' } }],
          gives: { kind: 'null' },
        },
        says: 'opens what was said to and brings its page to the front',
      },
    },
  },
  actions: {
    kind: 'object',
    says: 'one action a key, the palette and a button all run',
    fields: {
      id: named('this action among the others'),
      title: named('what a person sees it called'),
      group: named('which group it is listed under'),
      kind: named('control, ui or command'),
      order: ranked('where it sits in its group, smaller first'),
      available: {
        shape: { kind: 'function', takes: [], gives: { kind: 'json' } },
        says: 'true when it can run now, else the sentence saying why not',
      },
      run: {
        shape: { kind: 'function', takes: [], gives: { kind: 'json' } },
        says: 'does it; what it throws is told and the person sees why',
      },
    },
  },
} as const

const places: readonly Contract[] = [
  {
    ...SHARED,
    name: POINT.gate,
    item: { ...SHARED.item, shape: PLACE_SHAPES.gate },
    arity: 'one',
    gives: 'nothing',
    binding: 'build',
    onError: 'the gate shows that this item cannot be read',
    summary: `The login gate: all the shell shows while nobody is signed in. ${FIXED}`,
    title: '登录门',
    trial: 'Sign out, then open the app: what it draws is all the shell shows.',
    example:
      'the application fixes this one when it is built; no member of a plugin is written here',
  },
  {
    ...SHARED,
    name: POINT.pages,
    arity: 'list',
    revision: 2,
    item: {
      kind: 'pure',
      fields: {
        id: 'string',
        title: 'string',
        order: 'number',
        icon: 'string',
        render: 'function',
      },
      shape: PLACE_SHAPES.pages,
    },
    gives: 'the tenant scope, and a subject when the page is brought up on one',
    binding: 'run',
    resolve: 'most-specific',
    onError: 'only this page shows that it cannot be read',
    summary: `The pages of the shell, in the order of their order and id. ${OPEN}`,
    title: '一级页面',
    example: EXAMPLE.pages,
    trial:
      'Publish it, then look in the sidebar: your page is there, and opening it draws what you wrote.',
  },
  {
    ...SHARED,
    name: POINT.sidebar,
    arity: 'list',
    revision: 2,
    item: {
      kind: 'pure',
      fields: { id: 'string', order: 'number', render: 'function' },
      shape: PLACE_SHAPES.sidebar,
    },
    gives: 'the tenant scope',
    binding: 'run',
    resolve: 'most-specific',
    onError: 'only this section shows that it cannot be read',
    summary: `The sections of the sidebar, in the order of their order and id. ${OPEN}`,
    title: '侧栏区',
    example: EXAMPLE.sidebar,
    trial: 'Publish it, then open the sidebar: your item is drawn among the ones there.',
  },
  {
    ...SHARED,
    name: POINT.float,
    arity: 'list',
    revision: 2,
    item: {
      kind: 'pure',
      fields: { id: 'string', order: 'number', render: 'function' },
      shape: PLACE_SHAPES.float,
    },
    gives:
      'the tenant scope; grip, the attributes that let a person drag it; corner; dragging; and note, where the shell writes a note beside it',
    binding: 'run',
    resolve: 'most-specific',
    onError: 'only this item is not drawn',
    summary: `What floats over the whole application once somebody is signed in, in the order of their order and id. ${OPEN}`,
    title: '浮层',
    example: EXAMPLE.float,
    trial: 'Publish it, then open the app: it floats above whatever page is shown.',
  },
  {
    ...SHARED,
    name: POINT.back,
    arity: 'one',
    revision: 3,
    item: { kind: 'pure', fields: { id: 'string', render: 'function' }, shape: PLACE_SHAPES.back },
    gives:
      "the tenant scope; turn, which turns the application to its other face; home, which goes where the front's home goes; and, while something waits for an answer, the title of the page home goes to for it (from revision 3)",
    binding: 'run',
    resolve: 'most-specific',
    onError: 'only this item shows that it cannot be read; the shell still turns to the front',
    summary: `The back of the application: its other face once somebody is signed in. ${OPEN}`,
    title: '反面',
    example: EXAMPLE.back,
    trial: 'Publish it, then turn the app over: the other face is what you drew.',
  },
  {
    ...SHARED,
    name: POINT.say,
    arity: 'one',
    revision: 4,
    item: {
      kind: 'pure',
      fields: {
        id: 'string',
        targets: 'function',
        current: 'function',
        subscribe: 'function',
        say: 'function',
        show: 'function',
      },
      shape: PLACE_SHAPES.say,
    },
    gives: 'nothing: the shell hands the tenant scope with each call',
    binding: 'run',
    resolve: 'most-specific',
    onError:
      'a reading that throws or answers undefined lets nothing be said; a say that throws ends unknown and is not said again; with no said, no reply, or a reply that throws, the shell writes only that the words were taken',
    conformance:
      "from revision 2 the item may know pictures; from revision 3 a sent outcome may carry said, and reply(scope, said, listener) gives the listener the whole text the agent has said so far with coming, ended or unknown, and nothing after ended or unknown; from revision 4 the item names itself with id, and one of the tenant takes the place of the app's",
    summary: `Where the words a person says to the figure go, and what the agent says back: the item draws nothing, and the shell asks it afresh each time. ${OPEN}`,
    title: '说话位',
    example: EXAMPLE.say,
    trial: 'Publish it, then say something to the agent: what you wrote takes it.',
  },
]

export const shellContracts: readonly Contract[] = places.map(contract =>
  contract.name === POINT.gate ? { ...contract, scopes: NO_TENANT } : contract,
)

export const actionsContract: Contract = {
  ...SHARED,
  name: POINT.actions,
  arity: 'list',
  revision: 2,
  trial: 'Publish it, then open the palette or press its keys: your action is there and runs.',
  item: {
    kind: 'pure',
    shape: PLACE_SHAPES.actions,
    fields: {
      id: 'string',
      title: 'string',
      group: 'string',
      kind: 'string',
      order: 'number',
      available: 'function',
      run: 'function',
    },
  },
  gives: 'nothing: an action asks what it needs when it runs',
  resolve: 'most-specific',
  binding: 'run',
  onError: 'the action is not run, and the person is told why',
  summary:
    'The shell actions by name: what a key, the palette and a button run. A module puts its own; they leave with it. The actions of the shell itself are locked.',
  title: '外壳的动作',
  example: EXAMPLE.actions,
}

function attachedExample(name: string, keyed: boolean): string {
  const anchor = keyed ? `${name}:<key>` : name
  return copied(
    `{"point":"${name}","key":"${keyed ? '<key>' : ''}","id":"mine","rank":50,"module":"item.js","export":"item"}`,
    'item.js',
    [
      `// id and rank go on the member in plugin.json; anchor is "${anchor}", inside the item your code returns:`,
      `export const item = ({ React }) => ({ id: 'mine', order: 50, anchor: '${anchor}',`,
      "  render: ({ subject }) => React.createElement('div', null, subject) })",
    ],
  )
}

/** The contract of a point a view module declares: what is put there can change while running. */
export function pointContract(
  name: string,
  keyed: boolean,
  words: Readonly<{ title: string; summary?: string; key?: string; trial?: string }>,
): Contract {
  return {
    ...SHARED,
    name,
    arity: keyed ? 'keyed-list' : 'list',
    revision: 2,
    key: keyed ? (words.key ?? 'the key the host shows') : SHARED.key,
    item: {
      kind: 'pure',
      fields: { id: 'string', order: 'number', anchor: 'string', render: 'function' },
      shape: ATTACHED_SHAPE,
    },
    trial:
      words.trial ??
      `Publish it, then open where ${name} is shown: your item is drawn among the ones there.`,
    gives: 'the tenant scope and the subject the host shows',
    resolve: 'most-specific',
    binding: 'run',
    onError: 'only this item shows that it cannot be read',
    summary: words.summary ?? `The point ${name}.`,
    title: words.title,
    example: attachedExample(name, keyed),
  }
}

/** One thing a drawing on a point may say besides how it draws; the host of the point reads it. */
export type DrawingField = Readonly<{ shape: DeclaredShape; says: string }>

export type DrawingWords = Readonly<{
  name: string
  key: string
  summary: string
  title: string
  subject?: string
  example?: string
  scopes?: Scopes
  carries?: Readonly<Record<string, DrawingField>>
}>

const carried = (fields: Readonly<Record<string, DrawingField>>) =>
  Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, { ...field, optional: true as const }]),
  )

const drawingExample = (name: string): string =>
  copied(`{"point":"${name}","key":"<key>","module":"drawn.js","export":"drawn"}`, 'drawn.js', [
    'export const drawn = ({ React }) => ({ scope, subject, generic }) =>',
    "  React.createElement('div', null, generic())",
  ])

export function drawingContract(words: DrawingWords): Contract {
  const { subject, example, carries = {}, ...said } = words
  const told = subject === undefined ? 'the subject the host shows' : `the subject (${subject})`
  return {
    ...SHARED,
    ...said,
    example: example ?? drawingExample(words.name),
    arity: 'keyed-one',
    item: {
      kind: 'pure',
      fields: { render: 'function' },
      shape: { ...DRAWING_SHAPE, fields: { ...DRAWING_SHAPE.fields, ...carried(carries) } },
    },
    trial: `Publish it on a key of ${words.name}, then open the page: yours is drawn where the host would draw.`,
    gives: `the scope of the tenant, ${told}, and generic, the drawing the host uses when nothing is put`,
    resolve: 'most-specific',
    binding: 'run',
    onError: 'a drawing that throws falls back to the generic drawing of the host',
  }
}

export type FunctionWords = Readonly<{
  name: string
  title: string
  summary: string
  key: string
  keyFrom?: string
  gives: string
  onError: string
  trial: string
  example: string
  functions: Readonly<
    Record<string, Readonly<{ shape: DeclaredShape; says: string; optional?: true }>>
  >
}>

export function functionContract({
  functions,
  keyFrom,
  summary,
  ...words
}: FunctionWords): Contract {
  return {
    ...SHARED,
    ...words,
    summary,
    keyFrom: keyFrom ?? null,
    arity: 'keyed-one',
    item: {
      kind: 'pure',
      fields: Object.fromEntries(
        Object.entries(functions).flatMap(([name, { optional }]) =>
          optional === true ? [] : [[name, 'function' as const]],
        ),
      ),
      shape: { kind: 'object', says: summary, fields: functions },
    },
    resolve: 'most-specific',
    binding: 'run',
  }
}

const { render: DRAWS } = DRAWING_SHAPE.fields

export function choiceContract(
  words: Omit<DrawingWords, 'example' | 'subject' | 'scopes'> &
    Readonly<{ subject: string; example: string; keyShape?: DeclaredShape }>,
): Contract {
  const { subject, carries = {}, ...said } = words
  return {
    ...SHARED,
    ...said,
    arity: 'keyed-list',
    item: {
      kind: 'pure',
      fields: { id: 'string', title: 'string', render: 'function' },
      shape: {
        kind: 'object',
        says: 'one drawing on a key of this point, among the others there',
        fields: {
          id: named(
            'this drawing among the others on the key; write it on the member in plugin.json',
          ),
          title: named('what a person picks it by; the title of the member when left out'),
          render: DRAWS,
          source: DRAWING_SHAPE.fields.source,
          ...carried(carries),
        },
      },
    },
    trial: `Publish it on a key of ${words.name}, then open what has that key: yours is there to pick.`,
    gives: `the scope of the tenant, the subject (${subject}), and generic, the drawing the host uses without it`,
    resolve: 'most-specific',
    binding: 'run',
    onError:
      'a drawing that throws is told by name with the reason, and the host draws its own in that place',
  }
}

type Spot = Readonly<{ point: string; key: string; id: string; rank: number }>

function anchored(anchor: string): Readonly<{ point: string; key: string }> {
  const at = anchor.indexOf(':')
  return at === -1
    ? { point: anchor, key: '' }
    : { point: anchor.slice(0, at), key: anchor.slice(at + 1) }
}

const SPOT: { readonly [K in SlotName]: (item: ItemOf<K>) => Spot } = {
  gate: () => ({ point: POINT.gate, key: '', id: '', rank: 0 }),
  pages: item => ({ point: POINT.pages, key: '', id: item.id, rank: item.order }),
  sidebar: item => ({ point: POINT.sidebar, key: '', id: item.id, rank: item.order }),
  float: item => ({ point: POINT.float, key: '', id: item.id, rank: item.order }),
  back: () => ({ point: POINT.back, key: '', id: '', rank: 0 }),
  say: () => ({ point: POINT.say, key: '', id: '', rank: 0 }),
  attached: item => ({ ...anchored(item.anchor), id: item.id, rank: item.order }),
  actions: item => ({ point: POINT.actions, key: '', id: item.id, rank: item.order }),
}

/** A render function has no digest of its own: the instance that put it stands for its content. */
export function entryOf<K extends SlotName>(
  slot: K,
  item: ItemOf<K>,
  instance: Instance,
  scope: Scope = [],
  lock = false,
): Entry {
  const digest = `${instance.fiber}#${instance.generation}`
  return { ...SPOT[slot](item), scope, digest, item, ...(lock && { lock: true as const }) }
}

export type SlotView<K extends SlotName = SlotName> = Readonly<{
  items: readonly ItemOf<K>[]
  conflicts: readonly SlotConflict[]
}>

const NOTHING: SlotView<never> = { items: [], conflicts: [] }

function conflictOf(slot: SlotName, entries: readonly Placed[]): SlotConflict {
  const [first] = entries as readonly [Placed<Partial<AttachedItem>>, ...Placed[]]
  const by = entries.map(entry => entry.instance.fiber)
  return { slot, anchor: first.item.anchor, id: first.id, by }
}

function oneView<K extends 'gate' | 'back' | 'say'>(
  registry: Registry,
  slot: K,
  asker: Scope,
): SlotView<K> {
  const answer = ask<ItemOf<K>>(registry, POINT[slot], '', asker)
  if (answer.kind === 'one') return { items: [answer.entry.item], conflicts: [] }
  if (answer.kind !== 'conflict') return NOTHING
  return { items: [], conflicts: [conflictOf(slot, answer.entries)] }
}

function listView<K extends SlotName>(
  registry: Registry,
  slot: K,
  point: string,
  asker: Scope,
): SlotView<K> {
  const listing = list<ItemOf<K>>(registry, point, null, asker)
  if (listing.kind !== 'read') return NOTHING
  return {
    items: listing.items.map(item => item.entry.item),
    conflicts: listing.conflicts.map(entries => conflictOf(slot, entries)),
  }
}

const LISTED: readonly string[] = ['list', 'keyed-list']

const byText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

const byOrderThenId = (left: AttachedItem, right: AttachedItem): number =>
  left.order - right.order || byText(left.id, right.id) || byText(left.anchor, right.anchor)

/** A declared point that holds a list of drawn items, and is not one of the places of the shell, is a place something can be attached to. */
function attachedView(registry: Registry, asker: Scope): SlotView<'attached'> {
  const declared = list<Contract>(registry, CATALOG, null, deployment)
  if (declared.kind !== 'read') return NOTHING
  const own: readonly string[] = Object.values(POINT)
  const views = declared.items
    .filter(item => item.entry.item.item.fields['render'] === 'function')
    .filter(item => item.entry.item.item.fields['anchor'] === 'string')
    .filter(item => LISTED.includes(item.entry.item.arity))
    .map(item => item.entry.key)
    .filter(name => !own.includes(name))
    .map(name => listView(registry, 'attached', name, asker))
  return {
    items: views.flatMap(view => view.items).sort(byOrderThenId),
    conflicts: views.flatMap(view => view.conflicts),
  }
}

const VIEW: { readonly [K in SlotName]: (registry: Registry, asker: Scope) => SlotView<K> } = {
  gate: (registry, asker) => oneView(registry, 'gate', asker),
  pages: (registry, asker) => listView(registry, 'pages', POINT.pages, asker),
  sidebar: (registry, asker) => listView(registry, 'sidebar', POINT.sidebar, asker),
  float: (registry, asker) => listView(registry, 'float', POINT.float, asker),
  back: (registry, asker) => oneView(registry, 'back', asker),
  say: (registry, asker) => oneView(registry, 'say', asker),
  attached: attachedView,
  actions: (registry, asker) => listView(registry, 'actions', POINT.actions, asker),
}

export function viewOf<K extends SlotName>(
  registry: Registry,
  slot: K,
  asker: Scope = deployment,
): SlotView<K> {
  return VIEW[slot](registry, asker)
}

/** The views of one shell, in which an action can always be asked whether it may run now: one whose answer throws may not, and what it threw is told once, until it answers again. */
export function viewsAskedSafely(
  tell: Parameters<typeof askedSafely>[0],
): (registry: Registry, slot: SlotName, asker?: Scope) => SlotView {
  const safe = askedSafely(tell)
  return (registry, slot, asker) => {
    if (slot !== 'actions') return viewOf(registry, slot, asker)
    const read = viewOf(registry, slot, asker)
    return { ...read, items: read.items.map(safe) }
  }
}

/** Two views are one when they hold the same items in the same order and name the same conflicts. */
export function sameView(left: SlotView, right: SlotView): boolean {
  return (
    left.items.length === right.items.length &&
    left.items.every((item, index) => item === right.items[index]) &&
    JSON.stringify(left.conflicts) === JSON.stringify(right.conflicts)
  )
}
