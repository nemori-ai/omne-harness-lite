import { type Context, type Plugin, Service } from '@deepseek-ai/cordis'
import { ask, declare, deployment, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { TOOL_FILE_COMPARERS_POINT, type FileComparer } from '@omne-harness/tool-contract/provider'

const EXAMPLE = [
  'An official plugin puts one, it is not published:',
  '{ point: "tool.file-comparers", key: "xlsx", item: {',
  '  extension: "xlsx",',
  '  maxBytes: 52428800,',
  '  meant: "Sheet1!B2:D5 for cells, Sheet1 for a whole sheet",',
  '  compare: async ({ now, base, isNew, meant, at, signal }) =>',
  '    ({ kind: "within", changed: ["Sheet1!B2"], followed: [], notices: [], unknown: [] }),',
  '} }',
].join('\n')

const comparersContract: Contract = Object.freeze({
  name: TOOL_FILE_COMPARERS_POINT,
  title: '交付前的比法',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the extension of the files it compares, in lower case and without a dot',
  gives:
    'the bytes of a file about to be handed over, those of the one it was made from, and the places that were to change',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      extension: 'string',
      maxBytes: 'number',
      meant: 'string',
      compare: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'how the files of one extension are compared with what they were made from',
      fields: Object.freeze({
        extension: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the extension, the same as the key',
        }),
        maxBytes: Object.freeze({
          shape: Object.freeze({ kind: 'integer' }),
          says: 'the largest file it takes; a larger one is handed over and said not to be compared',
        }),
        meant: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'one sentence: how the places that were to change are written for such a file',
        }),
        compare: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'input', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'what became of the file: within, beyond, same, broken, needs-base, new or not-compared; it changes nothing',
        }),
      }),
    } as const),
  }),
  trial:
    'Files publish of a file with this extension, with base and meant, tells in its receipt what was found.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a comparer that throws, takes too long or answers anything else, and an extension with two of them, compares nothing: the file is handed over and the receipt says that nobody checked it',
  version: 1,
  revision: 1,
  keys: 'public',
  conformance: null,
  scopes: Object.freeze({
    only: 'deployment',
    why: 'judges-or-records',
    note: 'Whether a file is handed over hangs on the answer; one that always says all is well would switch the check off.',
  }),
  summary:
    'Who compares a file with the one it was made from before Files hands it over, by extension. It is asked anew at every delivery.',
  example: EXAMPLE,
})

type Held = FileComparer & Readonly<{ lend(): Lent | null; close(): Promise<void> }>
type Lent = Readonly<{ comparer: FileComparer; withdrawn: AbortSignal; release(): void }>

/** A comparer while it is on the point: closed, it is lent no more, and is off once it is back. */
function held(comparer: FileComparer): Held {
  const withdrawal = new AbortController()
  const back = Promise.withResolvers<void>()
  let lent = 0
  const settle = (): void => {
    if (withdrawal.signal.aborted && lent === 0) back.resolve()
  }
  return {
    ...comparer,
    lend() {
      if (withdrawal.signal.aborted) return null
      lent += 1
      let isBack = false
      return {
        comparer,
        withdrawn: withdrawal.signal,
        release() {
          if (isBack) return
          isBack = true
          lent -= 1
          settle()
        },
      }
    },
    close() {
      withdrawal.abort()
      settle()
      return back.promise
    },
  }
}

/**
 * The point `tool.file-comparers`, closed: who compares a file before it is handed over, by extension.
 * @owner packages/tool/tool-cordis-contract
 */
export class ToolFileComparersService extends Service {
  static readonly provide = 'toolFileComparers'
  protected readonly tree: DynamisService
  constructor(ctx: Context) {
    super(ctx, ToolFileComparersService.provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(comparersContract)])
  }

  contribute(comparer: FileComparer): void {
    if (!/^[a-z0-9]+$/u.test(comparer.extension))
      throw new TypeError(`${JSON.stringify(comparer.extension)} is not an extension in lower case`)
    const item = held(comparer)
    const { tree } = this
    this.ctx.effect(
      () =>
        tree.put(
          by => [
            {
              point: TOOL_FILE_COMPARERS_POINT,
              key: comparer.extension,
              id: '',
              scope: deployment,
              rank: 0,
              digest: `${comparer.extension}@${by.fiber}#${by.generation}`,
              item,
              lock: true,
            },
          ],
          { drain: () => item.close() },
        ),
      'toolFileComparers.contribute',
    )
  }

  /** Null: nobody compares such files now, or two would. */
  lend(extension: string): Lent | null {
    const one = ask<Held>(this.tree.registry(), TOOL_FILE_COMPARERS_POINT, extension, deployment)
    return one.kind === 'one' ? one.entry.item.lend() : null
  }
}
export const toolFileComparersKey = ToolFileComparersService.provide

export const toolFileComparersPlugin: Plugin.Object = {
  name: 'tool-file-comparers',
  inject: [dynamisKey],
  apply(ctx: Context) {
    new ToolFileComparersService(ctx)
  },
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    toolFileComparers: ToolFileComparersService
  }
}
