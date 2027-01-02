import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<Record<string, { readonly rule: Rule; readonly optional?: true }>>

const text = { kind: 'text' } as const
const anyText = { kind: 'string' } as const
const tenant = { kind: 'tenant' } as const
const revision = { kind: 'revision' } as const
const boolean = { kind: 'boolean' } as const
const json = { kind: 'json' } as const
const nothing = { kind: 'null' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const nullable = <const R extends Rule>(rule: R) =>
  ({ kind: 'one-of', rules: [rule, nothing] }) as const

const assetQuery = object({ category: { rule: text, optional: true }, name: { rule: text } })
const independentRef = {
  kind: { rule: literal('independent') },
  providerId: { rule: text },
  definitionId: { rule: text },
} as const
const ownerQuery = {
  kind: 'one-of',
  rules: [
    object({
      kind: { rule: literal('asset') },
      category: { rule: text, optional: true },
      name: { rule: text },
    }),
    object(independentRef),
  ],
} as const
const owner = {
  kind: 'one-of',
  rules: [
    object({ kind: { rule: literal('asset') }, category: { rule: text }, name: { rule: text } }),
    object(independentRef),
  ],
} as const
const listScope = {
  kind: 'one-of',
  rules: [
    object({ kind: { rule: literal('asset') }, asset: { rule: assetQuery, optional: true } }),
    object({ kind: { rule: literal('independent') } }),
  ],
} as const
const count = { kind: 'count' } as const
const array = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const
const oneOf = <const R extends readonly Rule[]>(...rules: R) => ({ kind: 'one-of', rules }) as const

const creation = literal('none', 'data', 'directory')
const categoryView = object({
  category: { rule: text },
  title: { rule: text },
  summary: { rule: text },
  creation: { rule: creation },
})
const creationDetail = oneOf(
  object({ kind: { rule: literal('none') } }),
  object({ kind: { rule: literal('data') }, schema: { rule: json } }),
  object({
    kind: { rule: literal('directory') },
    limits: {
      rule: object({
        files: { rule: count },
        fileBytes: { rule: count },
        totalBytes: { rule: count },
      }),
    },
    nameAt: { rule: text, optional: true, since: 8 },
  }),
)

const capability = { category: { rule: text }, name: { rule: text } } as const
const ofTenant = { tenant: { rule: tenant } } as const
const assetSummary = object({
  title: { rule: anyText },
  description: { rule: anyText },
  facts: {
    rule: {
      kind: 'array',
      item: object({ name: { rule: anyText }, text: { rule: anyText } }),
      max: 8,
    },
  },
})
/** Who published the version held: a person, an agent in its session, or not known; from revision 5. */
const publisher = oneOf(
  object({
    kind: { rule: literal('person') },
    through: { rule: text, optional: true, since: 19 },
    takenFrom: { rule: text, optional: true, since: 19 },
  }),
  object({ kind: { rule: literal('agent') }, session: { rule: text } }),
  object({ kind: { rule: literal('unknown') } }),
)
const assetRow = object({
  ...capability,
  version: { rule: text },
  selection: { rule: literal('follow', 'pinned') },
  enabled: { rule: boolean },
  holding: { rule: text },
  origin: { rule: literal('customized', 'official') },
  settingsHolding: {
    rule: object({ providerId: { rule: text }, definitionId: { rule: text } }),
    optional: true,
    since: 11,
  },
  summary: { rule: nullable(assetSummary) },
  from: { rule: text, optional: true, since: 2 },
  publisher: { rule: publisher, optional: true, since: 5 },
})
/** What a line of an effect says: empty where there is nothing to say, such as a place in effect. */
const said = { kind: 'string' } as const
/** What a person sees a member and its point called in the app; there when one is written, from revision 3. */
const titles = {
  title: { rule: text, optional: true, since: 3 },
  pointTitle: { rule: text, optional: true, since: 3 },
} as const
const impactLine = object({
  mark: { rule: literal('+', '-', '~', '!') },
  of: { rule: nullable(text) },
  point: { rule: text },
  key: { rule: said },
  id: { rule: nullable(text) },
  says: { rule: said },
  ...titles,
})
const givenElsewhere = object({
  category: { rule: text },
  categoryTitle: { rule: text },
  name: { rule: text },
  says: { rule: said },
})
/** Where a held one is placed and whether each place is in effect, what disabling or removing it takes back, from revision 9 the hosts it reaches, from revision 14 what each place gives in other categories, such as the tools of a member, and from revision 15 what it gives there from none of its places, such as the tools of a part the operator runs for it; from revision 16 whether all of that could be read. */
const assetEffect = object({
  places: {
    rule: array(
      object({
        point: { rule: text },
        key: { rule: said },
        id: { rule: nullable(text) },
        side: { rule: nullable(literal('client', 'server')) },
        category: { rule: nullable(text) },
        categoryTitle: { rule: nullable(text) },
        standing: { rule: text },
        says: { rule: said },
        ...titles,
        code: { rule: boolean, optional: true, since: 6 },
        gives: {
          rule: array(givenElsewhere),
          optional: true,
          since: 14,
        },
      }),
    ),
  },
  clients: { rule: nullable(array(object({ label: { rule: text }, says: { rule: said } }))) },
  advice: { rule: nullable(text) },
  disable: { rule: nullable(array(impactLine)) },
  remove: { rule: nullable(array(impactLine)) },
  reaches: { rule: array(text), optional: true, since: 9 },
  gives: { rule: array(givenElsewhere), optional: true, since: 15 },
  givesCompleteness: { rule: literal('complete', 'partial'), optional: true, since: 16 },
})
const assetContent = oneOf(
  object({ kind: { rule: literal('data') }, body: { rule: json } }),
  object({
    kind: { rule: literal('directory') },
    entries: { rule: array(object({ path: { rule: text }, bytes: { rule: count } })) },
  }),
)
const standing = oneOf(
  object({ kind: { rule: literal('selected') } }),
  object({
    kind: { rule: literal('filtered') },
    reason: { rule: literal('disabled', 'ineligible', 'blocked') },
    by: { rule: nullable(text) },
  }),
  object({ kind: { rule: literal('unavailable') }, layer: { rule: text } }),
)
const manifest = array(object({ path: { rule: text }, bytes: { rule: count } }))
const versionRead = oneOf(
  object({ kind: { rule: literal('data') }, body: { rule: json } }),
  object({
    kind: { rule: literal('directory') },
    entries: {
      rule: array(object({ path: { rule: text }, bytes: { rule: count }, digest: { rule: text } })),
    },
  }),
  object({
    kind: { rule: literal('part') },
    part: { rule: { kind: 'bytes' } },
    next: { rule: oneOf(count, nothing) },
    bytes: { rule: count },
  }),
)
const received = array(object({ path: { rule: text }, bytes: { rule: count } }))

/** The one expectation a publish can state: the asset is new on the tenant's layer (AS-37). */
const expectation = { expect: { rule: literal('absent'), optional: true, since: 12 } } as const
const createRequest = { ...capability, body: { rule: json }, ...expectation } as const
const beginRequest = { ...capability, manifest: { rule: manifest }, ...expectation } as const
const checkedContent = oneOf(
  object({ kind: { rule: literal('data') }, body: { rule: json } }),
  object({ kind: { rule: literal('upload') }, upload: { rule: text } }),
)
const holdingRequest = { holding: { rule: text } } as const
const assetRequest = oneOf(
  object({ kind: { rule: literal('create-asset') }, ...createRequest }),
  object({ kind: { rule: literal('begin-asset-upload') }, ...beginRequest }),
  object({ kind: { rule: literal('commit-asset-upload') } }),
  object({
    kind: { rule: literal('set-asset-enabled') },
    ...holdingRequest,
    enabled: { rule: boolean },
  }),
  object({ kind: { rule: literal('remove-asset') }, ...holdingRequest }),
)

const publishedFields = {
  version: { rule: text },
  holding: { rule: text },
  changed: { rule: boolean },
  note: { rule: anyText, optional: true, since: 23 },
} as const
const uploadFields = { partBytes: { rule: count }, received: { rule: received } } as const

const itemTarget = { tenant: { rule: tenant }, owner: { rule: ownerQuery }, item: { rule: text } }
const writeTarget = {
  ...itemTarget,
  operation: { rule: text },
  expectedRevision: { rule: revision },
} as const

const presence = {
  kind: 'one-of',
  rules: [
    object({ kind: { rule: literal('unset') } }),
    object({ kind: { rule: literal('set') }, value: { rule: json } }),
  ],
} as const
const editable = {
  kind: 'one-of',
  rules: [
    object({ kind: { rule: literal('yes') } }),
    object({
      kind: { rule: literal('no') },
      reason: { rule: literal('locked', 'not-a-source', 'prohibited-above') },
    }),
  ],
} as const
const secretState = literal('unset', 'available', 'revoked', 'unreadable')
const layer = literal('default', 'organization', 'tenant')

const head = {
  owner: { rule: owner },
  item: { rule: text },
  revision: { rule: revision },
  declaration: {
    rule: object({
      title: { rule: anyText },
      purpose: { rule: anyText },
      appliesAt: { rule: anyText },
      clearEffect: { rule: anyText },
      group: {
        rule: object({
          id: { rule: text },
          title: { rule: anyText },
          description: { rule: anyText },
        }),
      },
    }),
  },
} as const

/** What was set of it does not stand under the declaration of now: why, and what there is to do. Nothing of the item is in force. */
const unsettled = {
  rule: object({ reason: { rule: anyText }, now: { rule: anyText } }),
  optional: true,
  since: 22,
} as const

const settingView = {
  kind: 'one-of',
  rules: [
    object({
      ...head,
      kind: { rule: literal('ordinary') },
      valueSchema: { rule: json },
      default: { rule: presence },
      own: { rule: presence },
      effective: { rule: object({ value: { rule: presence }, source: { rule: nullable(layer) } }) },
      lockedBy: { rule: nullable(literal('organization')) },
      editable: { rule: editable },
      enumLabels: {
        rule: array(
          object({
            value: { rule: json },
            title: { rule: anyText },
            description: { rule: anyText },
          }),
        ),
        optional: true,
        since: 7,
      },
      unit: { rule: anyText, optional: true, since: 7 },
      experiment: {
        rule: object({ consequence: { rule: anyText }, impact: { rule: anyText } }),
        optional: true,
        since: 17,
      },
      retired: {
        rule: object({ reason: { rule: anyText }, now: { rule: anyText } }),
        optional: true,
        since: 17,
      },
      unsettled,
    }),
    object({
      ...head,
      kind: { rule: literal('permission') },
      choices: {
        rule: {
          kind: 'array',
          item: object({
            value: { rule: text },
            label: { rule: anyText },
            description: { rule: anyText },
            permitsOperation: { rule: boolean },
          }),
        },
      },
      default: { rule: text },
      own: { rule: nullable(text) },
      targets: {
        rule: { kind: 'array', item: object({ target: { rule: text }, pick: { rule: text } }) },
        optional: true,
        since: 13,
      },
      effective: {
        rule: {
          kind: 'one-of',
          rules: [
            object({
              kind: { rule: literal('value') },
              value: { rule: text },
              source: { rule: layer },
            }),
            object({
              kind: { rule: literal('prohibited') },
              by: { rule: literal('organization', 'tenant') },
            }),
            object({ kind: { rule: literal('empty-bound') } }),
          ],
        },
      },
      undeclared: { rule: boolean, optional: true, since: 20 },
      unsettled,
      bound: { rule: nullable({ kind: 'array', item: text }) },
      editable: { rule: editable },
      unasked: {
        rule: array(object({ by: { rule: text }, target: { rule: text, optional: true } })),
        optional: true,
        since: 21,
      },
    }),
    object({
      ...head,
      kind: { rule: literal('secret') },
      own: { rule: secretState },
      official: { rule: secretState },
      editable: { rule: editable },
    }),
  ],
} as const

const settingInput = {
  kind: 'one-of',
  rules: [
    object({ kind: { rule: literal('ordinary') }, value: { rule: json } }),
    object({
      kind: { rule: literal('permission') },
      pick: { rule: text },
      target: { rule: text, optional: true, since: 13 },
    }),
    object({ kind: { rule: literal('secret') }, secret: { rule: text } }),
  ],
} as const

const empty = ruleCodec(object({}))
const written = ruleCodec(object({ revision: { rule: revision } }))
const notWritable = ruleCodec(
  object({
    reason: { rule: literal('locked', 'out-of-bound', 'prohibited-above', 'not-a-source') },
  }),
)

const refused = ruleCodec(
  object({ reason: { rule: anyText }, missing: { rule: array(text), optional: true } }),
)
const published = ruleCodec(object(publishedFields))
const holdingNotWritable = ruleCodec(object({ reason: { rule: literal('official', 'removed') } }))
const holdingNotFound = ruleCodec(object({ broughtBy: { rule: text, optional: true, since: 2 } }))
const holdingOutcomes = {
  succeeded: empty,
  'no-change': empty,
  'not-found': holdingNotFound,
  'not-writable': holdingNotWritable,
  conflict: empty,
} as const
const publishOutcomes = {
  succeeded: published,
  invalid: refused,
  'not-found': empty,
  conflict: empty,
} as const

const assetRead = { identity: 'login', effect: 'read', limit: 'small' } as const

const referenceState = oneOf(
  object({ kind: { rule: literal('held', 'disabled', 'absent', 'unknown') } }),
  object({ kind: { rule: literal('not-in-effect') }, says: { rule: anyText } }),
)
const portraitInline = oneOf(
  object({ kind: { rule: literal('text', 'code', 'caution') }, text: { rule: anyText } }),
  object({
    kind: { rule: literal('asset') },
    category: { rule: anyText },
    name: { rule: anyText },
    state: { rule: referenceState },
  }),
  object({ kind: { rule: literal('setting') }, item: { rule: anyText }, text: { rule: anyText } }),
)
const inlines = array(portraitInline)
const measuredText = object({
  name: { rule: anyText },
  text: { rule: anyText },
  bytes: { rule: count },
  shown: { rule: count },
})
const parts = array(object({ name: { rule: anyText }, bytes: { rule: count } }))
const entries = array(object({ path: { rule: anyText }, bytes: { rule: count } }))
/** The blocks a row's detail holds; their own rows open no further. */
const leafBlocks = [
  object({
    kind: { rule: literal('facts') },
    facts: { rule: array(object({ name: { rule: anyText }, value: { rule: inlines } })) },
  }),
  object({ kind: { rule: literal('share') }, parts: { rule: parts } }),
  object({
    kind: { rule: literal('bars') },
    bars: { rule: array(object({ label: { rule: inlines }, bytes: { rule: count } })) },
  }),
  object({ kind: { rule: literal('document', 'code') }, text: { rule: measuredText } }),
  object({ kind: { rule: literal('tree') }, entries: { rule: entries } }),
  object({
    kind: { rule: literal('footprint') },
    moment: { rule: literal('every-round', 'discovery', 'read', 'use', 'error', 'named') },
    what: { rule: anyText },
    texts: { rule: array(measuredText) },
  }),
  object({ kind: { rule: literal('note') }, text: { rule: anyText } }),
  object({ kind: { rule: literal('gap') }, says: { rule: anyText } }),
] as const
const cells = { cells: { rule: array(inlines) } } as const
const closed = { kind: 'array', item: oneOf(...leafBlocks), max: 0 } as const
const innerBlock = oneOf(
  ...leafBlocks,
  object({
    kind: { rule: literal('rows') },
    columns: { rule: array(anyText) },
    rows: { rule: array(object({ ...cells, detail: { rule: closed } })) },
  }),
)
const portraitBlock = oneOf(
  ...leafBlocks,
  object({
    kind: { rule: literal('rows') },
    columns: { rule: array(anyText) },
    rows: { rule: array(object({ ...cells, detail: { rule: array(innerBlock) } })) },
  }),
)
const assetPortrait = object({
  lead: { rule: nullable(object({ caption: { rule: anyText }, text: { rule: measuredText } })) },
  standing: { rule: inlines },
  sections: {
    rule: array(
      object({
        id: { rule: anyText },
        title: { rule: anyText },
        blocks: { rule: array(portraitBlock) },
      }),
    ),
  },
})
const assetWrite = { identity: 'login', effect: 'commit', limit: 'small' } as const

export type SettingView = RuleValue<typeof settingView>
export type SettingInput = RuleValue<typeof settingInput>
export type CategoryView = RuleValue<typeof categoryView>
export type CreationDetail = RuleValue<typeof creationDetail>
export type AssetRowView = RuleValue<typeof assetRow>
export type AssetContentView = RuleValue<typeof assetContent>
export type AssetStandingView = RuleValue<typeof standing>
export type AssetRequest = RuleValue<typeof assetRequest>
export type AssetPortraitView = RuleValue<typeof assetPortrait>

const wordsSaid = ruleCodec(object({ text: { rule: anyText } }))
const packageRead = oneOf(
  object({
    kind: { rule: literal('files') },
    version: { rule: text },
    entries: {
      rule: array(object({ path: { rule: text }, bytes: { rule: count }, digest: { rule: text } })),
    },
  }),
  object({
    kind: { rule: literal('part') },
    part: { rule: { kind: 'bytes' } },
    next: { rule: nullable(count) },
  }),
)

export const assetsProtocol = defineProtocol({
  name: 'assets',
  major: 1,
  operations: {
    'list-settings': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(
        object({
          tenant: { rule: tenant },
          scope: { rule: listScope },
          after: { rule: nullable(text) },
          limit: { rule: { kind: 'page-limit' } },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            items: { rule: { kind: 'array', item: settingView } },
            next: { rule: nullable(text) },
            completeness: { rule: literal('complete', 'partial') },
          }),
        ),
        'not-visible': empty,
        conflict: empty,
      },
    },
    'describe-setting': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(itemTarget)),
      outcomes: {
        succeeded: ruleCodec(object({ item: { rule: settingView } })),
        'not-visible': empty,
        conflict: empty,
      },
    },
    'set-setting': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      byPerson: true,
      body: ruleCodec(object({ ...writeTarget, value: { rule: settingInput } })),
      outcomes: {
        succeeded: written,
        'no-change': empty,
        'not-visible': empty,
        invalid: empty,
        conflict: empty,
        'not-writable': notWritable,
      },
    },
    'clear-setting': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      byPerson: true,
      body: ruleCodec(
        object({ ...writeTarget, target: { rule: text, optional: true, since: 13 } }),
      ),
      outcomes: {
        succeeded: written,
        'no-change': empty,
        'not-visible': empty,
        invalid: empty,
        conflict: empty,
        'not-writable': notWritable,
      },
    },
    'list-categories': {
      delegable: true,
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(
        object({
          after: { rule: nullable(text) },
          limit: { rule: { kind: 'page-limit' } },
          tenant: { rule: tenant, optional: true, since: 4 },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            items: { rule: { kind: 'array', item: categoryView } },
            next: { rule: nullable(text) },
          }),
        ),
      },
    },
    'describe-category': {
      delegable: true,
      ...assetRead,
      body: ruleCodec(
        object({
          category: { rule: text },
          tenant: { rule: tenant, optional: true, since: 4 },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            category: { rule: text },
            title: { rule: text },
            summary: { rule: text },
            hint: { rule: nullable(anyText) },
            creation: { rule: creationDetail },
          }),
        ),
        'not-found': empty,
      },
    },
    'list-assets': {
      delegable: true,
      ...assetRead,
      body: ruleCodec(
        object({
          ...ofTenant,
          category: { rule: text },
          after: { rule: nullable(text) },
          limit: { rule: { kind: 'page-limit' } },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            items: { rule: array(assetRow) },
            next: { rule: nullable(text) },
            completeness: { rule: literal('complete', 'partial') },
          }),
        ),
        'not-found': empty,
        invalid: empty,
      },
    },
    'describe-asset': {
      delegable: true,
      ...assetRead,
      body: ruleCodec(object({ ...ofTenant, ...capability })),
      outcomes: {
        succeeded: ruleCodec(
          object({
            item: { rule: assetRow },
            revision: { rule: count },
            content: { rule: assetContent },
            standing: { rule: standing },
            settings: { rule: boolean },
            effect: { rule: assetEffect, optional: true, since: 2 },
          }),
        ),
        'not-found': empty,
      },
    },
    'describe-asset-portrait': {
      delegable: true,
      ...assetRead,
      since: 10,
      body: ruleCodec(object({ ...ofTenant, ...capability })),
      outcomes: {
        succeeded: ruleCodec(object({ portrait: { rule: nullable(assetPortrait) } })),
        'not-found': empty,
      },
    },
    'create-asset': {
      delegable: true,
      ...assetWrite,
      limit: 'input',
      body: ruleCodec(object({ ...ofTenant, operation: { rule: text }, ...createRequest })),
      outcomes: publishOutcomes,
    },
    'begin-asset-upload': {
      delegable: true,
      ...assetWrite,
      limit: 'input',
      body: ruleCodec(object({ ...ofTenant, operation: { rule: text }, ...beginRequest })),
      outcomes: {
        succeeded: ruleCodec(object(uploadFields)),
        invalid: refused,
        'not-found': empty,
        conflict: empty,
        limited: empty,
      },
    },
    'append-asset-upload': {
      delegable: true,
      ...assetWrite,
      limit: 'input',
      body: ruleCodec(
        object({
          ...ofTenant,
          upload: { rule: text },
          path: { rule: text },
          offset: { rule: count },
          bytes: { rule: { kind: 'bytes' } },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(object({ received: { rule: count } })),
        'not-found': empty,
        invalid: refused,
      },
    },
    'commit-asset-upload': {
      delegable: true,
      ...assetWrite,
      body: ruleCodec(
        object({
          ...ofTenant,
          upload: { rule: text },
          takenFrom: { rule: text, optional: true, since: 19 },
        }),
      ),
      outcomes: publishOutcomes,
    },
    'discard-asset-upload': {
      delegable: true,
      ...assetWrite,
      since: 19,
      body: ruleCodec(object({ ...ofTenant, upload: { rule: text } })),
      outcomes: { succeeded: empty },
    },
    /** What a create or a commit of this content would answer, with nothing written and the upload kept (AS-38). */
    'check-asset': {
      delegable: true,
      ...assetRead,
      limit: 'input',
      since: 12,
      body: ruleCodec(
        object({ ...ofTenant, ...capability, ...expectation, content: { rule: checkedContent } }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({ version: { rule: text }, references: { rule: array(object(capability)) } }),
        ),
        invalid: refused,
        'not-found': empty,
        conflict: empty,
      },
    },
    'read-asset-version': {
      delegable: true,
      ...assetRead,
      since: 12,
      body: ruleCodec(
        object({
          ...ofTenant,
          ...capability,
          version: { rule: text },
          path: { rule: text, optional: true },
          offset: { rule: count, optional: true },
          limit: { rule: count, optional: true },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(versionRead),
        'not-found': empty,
      },
    },
    'ask-extensions': {
      delegable: true,
      ...assetRead,
      since: 18,
      body: ruleCodec(
        object({
          ...ofTenant,
          command: { rule: literal('help', 'categories', 'list', 'show', 'impact', 'result') },
          params: { rule: json },
          upload: { rule: text, optional: true },
        }),
      ),
      outcomes: { succeeded: wordsSaid, invalid: wordsSaid },
    },
    'read-package': {
      delegable: true,
      ...assetRead,
      since: 18,
      body: ruleCodec(
        object({
          ...ofTenant,
          ...capability,
          path: { rule: text, optional: true },
          offset: { rule: count, optional: true },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(packageRead),
        invalid: wordsSaid,
        'not-found': empty,
      },
    },
    'set-asset-enabled': {
      delegable: true,
      ...assetWrite,
      body: ruleCodec(
        object({
          ...ofTenant,
          operation: { rule: text },
          ...holdingRequest,
          enabled: { rule: boolean },
        }),
      ),
      outcomes: holdingOutcomes,
    },
    'remove-asset': {
      ...assetWrite,
      body: ruleCodec(object({ ...ofTenant, operation: { rule: text }, ...holdingRequest })),
      outcomes: holdingOutcomes,
    },
    'query-asset-operation': {
      delegable: true,
      ...assetRead,
      limit: 'input',
      body: ruleCodec(
        object({ ...ofTenant, operation: { rule: text }, request: { rule: assetRequest } }),
      ),
      outcomes: {
        succeeded: ruleCodec(oneOf(object(publishedFields), object(uploadFields), object({}))),
        'no-change': empty,
        'not-committed': empty,
        'not-found': empty,
        'not-writable': holdingNotWritable,
        invalid: refused,
        conflict: empty,
        limited: empty,
      },
    },
  },
  observations: {
    'observe-assets': {
      identity: 'login',
      open: ruleCodec(object(ofTenant)),
      frame: ruleCodec(object({ kind: { rule: literal('changed') } })),
      ends: [],
    },
  },
})

export type AssetsProtocol = typeof assetsProtocol
