import type { Contract } from '@omne-harness/dynamis'
import type { Shape } from '@omne-harness/shape'
import type { PortFactory } from '@omne-harness/plugin-protocol'
import type { AskedCall, GuestForm } from './server-install.ts'

export const PORTS_POINT = 'plugin.ports'

/** Whom a port acts for in one call: the caller's principal, the tenant that holds the plugin, that plugin's name (the loader's, not the code's), and the tool call it is made in, when it is one: `asked` is that call as the host took it. */
export type PortCaller = Readonly<{
  principal: unknown
  tenant: string
  plugin: string
  call?: string
  asked?: AskedCall
}>

/** What one method of a port takes and answers, in a sentence each: data an agent reads before it writes a call. */
export type PortMethod = Readonly<{
  takes: Shape
  answers: string
  says?: string
  carriesCredential?: true
}>
export type PortEffect = 'read' | 'other'
export type PortConsent = Readonly<{ id: string; title: string; description: string }>
/** An item of `plugin.ports`. */
export type PortItem = Readonly<{
  make: PortFactory<PortCaller>
  methods: Readonly<Record<string, PortMethod>>
  effect?: PortEffect
  example: string
  consent?: PortConsent
}>
/** An item of `plugin.guest-forms`: how the item is made, what the code is to give back, and a member to copy. */
export type GuestFormItem = Readonly<{
  form: GuestForm
  gives: string
  example: string
  trial: string
}>
export const GUEST_FORMS_POINT = 'plugin.guest-forms'

export const EXEMPLARS_POINT = 'plugin.exemplars'
export type ExemplarItem = Readonly<{
  title: string
  summary: string
  files: Readonly<Record<string, string>>
}>

const point = (
  over: Pick<
    Contract,
    'name' | 'key' | 'gives' | 'onError' | 'summary' | 'title' | 'trial' | 'example'
  > &
    Partial<Pick<Contract, 'revision'>> &
    Readonly<{ shape: NonNullable<Contract['item']['shape']> }>,
  field: string,
): Contract => {
  const { shape, ...rules } = over
  return Object.freeze({
    tree: 'server',
    arity: 'keyed-one',
    keyFrom: null,
    item: Object.freeze({
      kind: 'pure',
      fields: Object.freeze({ [field]: 'function' }),
      shape,
    }),
    resolve: 'conflict',
    binding: 'build',
    version: 1,
    revision: 1,
    keys: 'public',
    conformance: null,
    scopes: {
      only: 'deployment',
      why: 'grants-itself',
      note: 'What a plugin may use and how its code becomes an item is lent by the hosts; a plugin cannot put it.',
    } as const,
    ...rules,
  })
}

const PORT_EXAMPLE = [
  'A domain lends one, it is not published by a plugin:',
  '{ point: "plugin.ports", key: "storage", item: { make, methods, example } }',
  'make(caller) answers the port that acts as that caller; each method takes data and answers data.',
].join('\n')

const GUEST_FORM_EXAMPLE = [
  'The host of a point puts one, it is not published by a plugin:',
  '{ point: "plugin.guest-forms", key: "<the point it is for>", item: { form, gives, example, trial } }',
  'form(made, context) makes the item of that point out of what the code of the plugin gave.',
].join('\n')

/** What a domain lends to the code of plugins: an item makes, for the caller of one call, the port that acts as that caller. */
export const portsContract: Contract = point(
  {
    name: PORTS_POINT,
    revision: 2,
    title: '借给 Plugin 的口',
    key: 'the name of a port, as a plugin writes it in needs',
    gives: 'a port for one caller; each method takes data and answers data',
    onError: 'a port that is not there answers unavailable; the plugin that needs it is not loaded',
    summary:
      'The ports a domain lends to the server code of plugins. A plugin names the ones it uses in needs; each call reaches the domain as the caller of the call.',
    shape: Object.freeze({
      kind: 'object',
      says: 'one port a domain lends to the code of plugins',
      fields: Object.freeze({
        make: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'caller', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'makes the port that acts as this caller for one call',
        }),
        methods: Object.freeze({
          shape: Object.freeze({
            kind: 'record',
            value: Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                takes: Object.freeze({
                  shape: Object.freeze({ kind: 'json' }),
                  says: 'the declared shape of what this method takes',
                }),
                answers: Object.freeze({
                  shape: Object.freeze({ kind: 'text' }),
                  says: 'what done, refused and unavailable mean here',
                }),
                says: Object.freeze({ shape: Object.freeze({ kind: 'text' }), optional: true }),
                carriesCredential: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: [true] }),
                  optional: true,
                  says: 'a refusal of this method does not echo what was given',
                }),
              }),
            }),
          }),
          says: 'each method by name: what it takes and what its answers mean',
        }),
        effect: Object.freeze({
          shape: Object.freeze({ kind: 'literal', values: ['read', 'other'] }),
          optional: true,
          says: 'read when nothing can be changed through it and nothing sent out; the tools of a plugin that needs only such ports, and reaches no host, do not ask by default',
        }),
        example: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'one call of it, to copy',
        }),
        consent: Object.freeze({
          shape: Object.freeze({
            kind: 'object',
            fields: Object.freeze({
              id: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
              title: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
              description: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
            }),
          }),
          optional: true,
          says: 'what a person allows on the page of the plugin first; until then each call answers refused with not-allowed, and the rest of the plugin works',
        }),
      }),
    } as const),
    trial:
      'It is lent by a domain, not published: a plugin that names this port in needs reaches it in its next call.',
    example: PORT_EXAMPLE,
  },
  'make',
)

/** Which points take the code of plugins, and how: an item turns what the code made into an item of that point. */
export const guestFormsContract: Contract = point(
  {
    name: GUEST_FORMS_POINT,
    title: 'Plugin 的专门写法',
    key: 'the name of the point that takes the code of plugins',
    gives: 'the item of that point, made from what the code of a plugin gave',
    onError: 'what a guest form cannot take fails that plugin, with the reason',
    summary:
      'The forms of the points of the server tree that wrap the code of plugins themselves. A point that takes functions and has no form here takes code the generic way, and the ports of a call come from the caller its rules name.',
    shape: Object.freeze({
      kind: 'object',
      says: 'how one point turns what the code of a plugin gave into an item of itself',
      fields: Object.freeze({
        form: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [
              Object.freeze({ name: 'made', shape: Object.freeze({ kind: 'json' }) }),
              Object.freeze({ name: 'context', shape: Object.freeze({ kind: 'json' }) }),
            ],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'makes the item of that point; it throws on what it cannot take',
        }),
        gives: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'what the code of a plugin is to give back',
        }),
        example: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'one member of that point, to copy',
        }),
        trial: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'how an author tries one and where the result shows',
        }),
      }),
    } as const),
    trial:
      'It is put by the host of the point, not published: a member of that point is then made by this form.',
    example: GUEST_FORM_EXAMPLE,
  },
  'form',
)

const EXEMPLAR_EXAMPLE = JSON.stringify({
  point: EXEMPLARS_POINT,
  key: 'notes-sample',
  data: {
    title: 'Sample note plugin',
    summary: 'One minimal plugin an author can export to the workspace and adapt.',
    files: {
      'plugin.json': JSON.stringify({
        schema: 1,
        name: 'notes-sample',
        summary: 'Sample note plugin.',
      }),
    },
  },
})

export const exemplarsContract: Contract = Object.freeze({
  name: EXEMPLARS_POINT,
  title: 'Plugin 范例',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the exemplar plugin (matches name in its plugin.json)',
  keyShape: Object.freeze({
    kind: 'pattern',
    pattern: '^[a-z][a-z0-9-]{0,63}$',
    says: 'lower-case letters, digits and hyphens',
  }),
  gives: 'nothing: the item is plain text files of a whole plugin, never loaded itself',
  item: Object.freeze({
    kind: 'data',
    fields: Object.freeze({ title: 'string', summary: 'string', files: 'object' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one whole plugin package as text files, for an author to export and adapt',
      fields: Object.freeze({
        title: Object.freeze({ shape: Object.freeze({ kind: 'text' }), says: 'short title' }),
        summary: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'what pieces it combines and when to copy it',
        }),
        files: Object.freeze({
          shape: Object.freeze({
            kind: 'record',
            value: Object.freeze({ kind: 'text' }),
            says: 'package-relative path to UTF-8 text, including plugin.json',
          }),
        }),
      }),
    }),
  }),
  resolve: 'most-specific',
  binding: 'run',
  onError: 'an exemplar whose manifest cannot be read is not listed',
  version: 1,
  revision: 1,
  keys: 'public',
  conformance: null,
  summary:
    'Complete working plugin exemplars contributed by each domain, exported to the workspace with OmneExtensions export.',
  trial:
    'Export one with OmneExtensions export (category plugin, name <key>, dir <dir>), edit and publish.',
  example: EXEMPLAR_EXAMPLE,
})
