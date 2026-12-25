import type { Registry, Scope } from '@omne-harness/dynamis'
import type { HandedEntry } from '@omne-harness/plugin-protocol'
import type { Shape } from '@omne-harness/shape'
import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import type { Revisions } from './revisions.ts'

export type Depth = 'tokens' | 'style' | 'render'

/** The rules of a point as its owner declared them, in the one shape both trees are shown in. */
export type PointRules = Readonly<{
  arity: 'one' | 'list' | 'keyed-one' | 'keyed-list'
  keyFrom: string | null
  key: string
  gives: string
  trial?: string
  item: Readonly<{
    kind: 'data' | 'pure' | 'effect'
    fields: readonly Readonly<{ name: string; kind: string }>[]
    shape?: Shape | string
  }>
  keyShape?: Shape | string
  resolve: 'conflict' | 'most-specific'
  binding: 'build' | 'run'
  onError: string
  version: number
  revision: number
  example: string | null
  scopes?: Readonly<{ only: 'deployment'; why: string; note: string }>
}>

export type Admission =
  | Readonly<{
      open: true
      way: 'data' | 'directory' | 'code'
      category?: string
      optional?: true
    }>
  | Readonly<{ open: false; reason: string }>

export type ClientPoint = Readonly<{
  name: string
  summary: string
  contract?: PointRules
  dataKeys?: readonly Readonly<{ name: string; now: string | null }>[]
  form?: Readonly<{ gives: string; example: string }>
}>

export type ClientTree = Readonly<{
  client: string
  points: readonly ClientPoint[]
  parts: readonly Readonly<{
    name: string
    label: string
    summary: string
    depths: readonly Depth[]
    within: string | null
    closed?: Readonly<{ why: string; note: string }>
  }>[]
  plugins: readonly Readonly<{
    name: string
    version: string
    state: 'loaded' | 'failed' | 'held'
    reason: string | null
    waiting?: readonly string[]
    elsewhere?: readonly Readonly<{ point: string; key: string; id?: string }>[]
    notCarried?: readonly Readonly<{ point: string; key: string; id?: string }>[]
  }>[]
  handed?: readonly string[]
  entries?: readonly Readonly<{ name: string; kind: HandedEntry['kind']; says: string }>[]
  runtime?: string
  ports?: readonly Readonly<{
    key: string
    example?: string
    methods: readonly Readonly<{ name: string; takes: string; answers: string; says?: string }>[]
  }>[]
  form?: string
}>

/** The extension trees one call can see. The scope of the asker comes from the binding, for the acting tenant; the model cannot give it. */
export type RuleData = Readonly<
  | { kind: 'object'; fields: Readonly<Record<string, FieldData>> }
  | { kind: 'array'; item: RuleData; max?: number; nonempty?: boolean }
  | { kind: 'one-of'; rules: readonly RuleData[] }
  | { kind: 'literal'; values: readonly (string | boolean)[] }
  | { kind: string }
>
export type FieldData = Readonly<{ rule: RuleData; optional?: boolean; since?: number }>

export type ProtocolRules = Readonly<{
  operations: Readonly<
    Record<
      string,
      Readonly<{
        identity: string
        effect: string
        since?: number
        body: RuleData
        outcomes: Readonly<Record<string, RuleData | true>>
      }>
    >
  >
  observations: Readonly<
    Record<
      string,
      Readonly<{
        identity: string
        since?: number
        open: RuleData
        frame: RuleData
        ends: readonly string[]
      }>
    >
  >
}>

export type ProtocolShown = Readonly<{
  name: string
  major: number
  revision: number
  held: 'deployment' | 'tenant'
  rules: ProtocolRules
}>

export type ClientsNow = readonly ClientTree[] | 'unavailable'

export type ExtensionSight = Readonly<{
  scope: Scope
  /** The registry of the server tree now, or unavailable when it cannot be read. */
  server(): Registry | 'unavailable'
  /** The clients of this tenant connected now: empty when none is; unavailable when they cannot be read. A call reads them once. */
  clients(): ClientsNow | Promise<ClientsNow>
  revisions: Revisions
  admission?(side: 'server' | 'client', name: string, rules: PointRules, form: boolean): Admission
  protocol?(name: string, major: number): ProtocolShown | 'not-found' | 'unavailable'
  protocols?(): readonly string[] | 'unavailable'
  memberTitle?(fiber: string, point: string, key: string, id: string): string | undefined
  serverRuntime?(): string | undefined
  categories?(): readonly Readonly<{
    category: string
    creation: string
    title: string
    summary: string
    when?: string
  }>[]
}>

/** Keyed by the call's abort signal: a checkpoint segment gets a narrowed context that keeps it. */
const attachments = new WeakMap<AbortSignal, ExtensionSight>()

export function extensionSightOf(
  context: Pick<ToolExecutionContext, 'signal'>,
): ExtensionSight | undefined {
  return attachments.get(context.signal)
}

export function attachExtensionSight(
  scope: ToolExecutionScope,
  sight: ExtensionSight,
): ToolExecutionScope {
  const context = scope.context
  attachments.set(context.signal, sight)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits: scope.limits,
    finish(exit) {
      if (finished !== undefined) return finished
      if (attachments.get(context.signal) === sight) attachments.delete(context.signal)
      finished = Promise.resolve().then(() => scope.finish(exit))
      return finished
    },
  }
}
