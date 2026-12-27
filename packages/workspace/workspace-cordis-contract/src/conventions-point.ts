import { Service, type Context } from '@deepseek-ai/cordis'
import {
  ask,
  declare,
  deployment,
  list,
  type Contract,
  type Entry,
  type Placed,
  type Registry,
  type Scope,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  CODE_CONVENTION,
  CONVENTION_NAME,
  conventionName,
  type ConventionName,
  type Interpretation,
  type Present,
  type WorkspaceConventions,
} from '@omne-harness/workspace-contract'

export const WORKSPACE_CONVENTIONS_POINT = 'workspace.conventions'

const text = { kind: 'text' } as const
const texts = { kind: 'array', item: text } as const
const SIGNS_MOST = 8

export const CONVENTION_EXAMPLE = JSON.stringify({
  point: WORKSPACE_CONVENTIONS_POINT,
  key: 'recipe-box',
  data: {
    title: '菜谱',
    says: 'One Markdown file per dish: ingredients first, then the steps.',
    signs: ['.recipe-box'],
    offer: '按菜谱看',
  },
})

const operationShape = {
  kind: 'object',
  says: 'one thing an agent can do in a directory that follows it, by a tool the same plugin brings',
  fields: {
    name: { shape: text, says: 'what the operation is called' },
    says: { shape: text, says: 'one line on what it does' },
    tool: {
      shape: text,
      says: 'the name of the tool that does it, which has programmable: true for a DRB to call it',
    },
    command: { shape: text, says: 'the command of that tool' },
    effect: {
      shape: { kind: 'literal', values: ['internal', 'external'] },
      says: 'external when it changes something outside this application',
    },
    requires: { shape: texts, says: 'the conditions a caller has to give' },
    paths: {
      shape: texts,
      says: 'the parameters that are paths, relative to the directory that is filled in',
    },
    fills: {
      shape: {
        kind: 'object',
        fields: {
          instance: { shape: text, says: 'the parameter the instance goes into' },
          directory: {
            shape: text,
            says: 'the parameter the directory goes into: the one declared, or one below it; the tool answers for that alone',
          },
        },
      },
      says: 'the two parameters that are filled in for the caller',
    },
  },
} as const

const conventionsContract: Contract = Object.freeze({
  name: WORKSPACE_CONVENTIONS_POINT,
  title: '内容约定',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the convention, as workspace.json writes it',
  keyShape: {
    kind: 'pattern',
    pattern: CONVENTION_NAME,
    says: 'lower-case letters, digits and hyphens, a letter first',
  },
  gives: 'nothing: the item is data and is not called',
  caller: 'none',
  item: Object.freeze({
    kind: 'data',
    fields: Object.freeze({ title: 'string', says: 'string' }),
    shape: {
      kind: 'object',
      says: 'how the content of a directory is organised, and how to tell',
      fields: {
        title: { shape: text, says: 'what a person sees it called' },
        says: { shape: text, says: 'one sentence for an agent that works in such a directory' },
        signs: {
          shape: {
            kind: 'array',
            max: SIGNS_MOST,
            item: {
              kind: 'pattern',
              pattern: '^(?!\\.{1,2}$)[^/\\u0000]+$',
              says: 'the name of a file or a directory, with no slash',
            },
          },
          optional: true,
          says: 'a directory that has something of one of these names directly in it is offered to be seen this way; nothing more follows from it',
        },
        skill: {
          shape: text,
          optional: true,
          says: 'the name of the Skill that says how to work in one; the plugin brings it on its own point',
        },
        operations: { shape: { kind: 'array', item: operationShape }, optional: true },
        offer: {
          shape: text,
          optional: true,
          says: 'what the button says that declares a directory so; 按 <title> 看 when it is not written',
        },
      },
    },
  }),
  trial:
    'Publish it, then make a directory that has one of its signs in it and open that directory in the files beside a session: the row offers to see it this way. Once taken, workspace.json says so.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a directory declared as a name that nothing or more than one thing interprets opens as code does, and says which it is',
  version: 1,
  revision: 1,
  keys: 'public',
  conformance: null,
  summary:
    'How the content of a directory is organised, by the name workspace.json declares it with. Read for the tenant who asks.',
  example: CONVENTION_EXAMPLE,
})

const CODE: Interpretation = Object.freeze({
  title: '代码',
  says: 'Files and directories as they are.',
})

const codeEntry: Entry<Interpretation> = {
  point: WORKSPACE_CONVENTIONS_POINT,
  key: CODE_CONVENTION,
  id: '',
  scope: deployment,
  rank: 0,
  digest: 'official',
  item: CODE,
  lock: true,
}

/** @owner packages/workspace/workspace-cordis-contract */
export abstract class WorkspaceConventionsService
  extends Service
  implements WorkspaceConventions<unknown>
{
  static readonly provide = 'workspaceConventions'

  /** The service owns the point: while it is there, `workspace.conventions` is declared and has `code`. */
  constructor(ctx: Context) {
    super(ctx, WorkspaceConventionsService.provide)
    const tree = ctx.get(dynamisKey) as DynamisService
    tree.put([declare(conventionsContract), codeEntry])
  }

  abstract readonly read: WorkspaceConventions<unknown>['read']
  abstract readonly of: WorkspaceConventions<unknown>['of']
  abstract readonly declare: WorkspaceConventions<unknown>['declare']
  abstract readonly fate: WorkspaceConventions<unknown>['fate']
}
export const workspaceConventionsKey = WorkspaceConventionsService.provide

/** What is on the point now for the scope that asks. */
export interface ConventionsOnPoint {
  /** `by` names who put each of those that differ. */
  presentFor(scope: Scope, convention: ConventionName): Present
  all(scope: Scope): ReadonlyMap<ConventionName, Interpretation> | null
  /** Calls back once what this scope reads is another than before. */
  watch(scope: Scope, changed: () => void): () => void
}

/** Of every scope: the listing leaves out what a deeper one puts over it, and asked by its name the two differ. */
function placedFor(registry: Registry, scope: Scope): readonly Placed[] | string {
  const read = list(registry, WORKSPACE_CONVENTIONS_POINT, null, scope)
  if (read.kind !== 'read') return read.reason
  return [...read.items, ...read.filtered].map(({ entry }) => entry).concat(...read.conflicts)
}

function readAs(registry: Registry, scope: Scope): string {
  const placed = placedFor(registry, scope)
  return JSON.stringify(
    typeof placed === 'string'
      ? placed
      : placed.map(({ key, digest, instance }) => [key, digest, instance.fiber]),
  )
}

export function conventionsOnPoint(ctx: Context): ConventionsOnPoint {
  const registry = () => (ctx.get(dynamisKey) as DynamisService).registry()

  function presentFor(scope: Scope, convention: ConventionName): Present {
    const answer = ask<Interpretation>(registry(), WORKSPACE_CONVENTIONS_POINT, convention, scope)
    switch (answer.kind) {
      case 'one':
        return { kind: 'one', interpretation: answer.entry.item }
      case 'none':
        return { kind: 'none' }
      case 'conflict':
        return { kind: 'conflict', by: answer.entries.map(({ instance }) => instance.fiber) }
      case 'unavailable':
        return { kind: 'unreadable', reason: answer.detail }
    }
  }

  return {
    presentFor,
    all(scope) {
      const placed = placedFor(registry(), scope)
      if (typeof placed === 'string') return null
      return new Map(
        placed
          .flatMap(({ key }) => conventionName(key) ?? [])
          .flatMap(name => {
            const present = presentFor(scope, name)
            return present.kind === 'one' ? [[name, present.interpretation] as const] : []
          }),
      )
    },
    watch(scope, changed) {
      let was = readAs(registry(), scope)
      return ctx.on('dynamis-cordis/changed', next => {
        const now = readAs(next, scope)
        if (now === was) return
        was = now
        changed()
      })
    },
  }
}
