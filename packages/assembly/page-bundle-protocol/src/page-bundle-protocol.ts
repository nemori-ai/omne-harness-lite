import { defineProtocol, ruleCodec, type Rule } from '@omne-harness/public-contract'

type Fields = Readonly<Record<string, { readonly rule: Rule }>>

const text = { kind: 'text' } as const
const count = { kind: 'count' } as const
const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const

/** One version the server supplies: its name, the digest of its manifest, and the four facts of its signed `release.json`. */
const version = object({
  version: { rule: text },
  digest: { rule: text },
  note: { rule: text },
  publisher: { rule: text },
  time: { rule: { kind: 'instant' } },
  commit: { rule: text },
})

const read = { identity: 'login', effect: 'read', limit: 'small' } as const

/** page-bundles/v1. A client asks which page bundles the server supplies and reads the files of one version. */
export const pageBundlesProtocol = defineProtocol({
  name: 'page-bundles',
  major: 1,
  operations: {
    list: {
      ...read,
      body: ruleCodec(object({})),
      outcomes: {
        succeeded: ruleCodec(object({ versions: { rule: { kind: 'array', item: version } } })),
      },
    },
    /** A part of one file of a version from an offset; with the digest the manifest gives the file. */
    'read-file': {
      ...read,
      body: ruleCodec(
        object({
          version: { rule: text },
          path: { rule: text },
          offset: { rule: count },
          limit: { rule: count },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            part: { rule: { kind: 'bytes' } },
            next: { rule: { kind: 'one-of', rules: [count, { kind: 'null' }] } },
            bytes: { rule: count },
            digest: { rule: text },
          }),
        ),
        'not-found': ruleCodec(
          object({ reason: { rule: { kind: 'literal', values: ['version', 'file'] } } }),
        ),
        limited: ruleCodec(object({})),
      },
    },
  },
  observations: {},
})

export type PageBundlesProtocol = typeof pageBundlesProtocol
