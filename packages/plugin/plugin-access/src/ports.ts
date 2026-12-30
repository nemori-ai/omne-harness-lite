import type {
  AccessContribution,
  AnswerOf,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import type {
  HandedEntry,
  Offered,
  PackageFile,
  PluginProtocol,
  PluginRefusal,
  ReportedPoint,
  ReportedPort,
  StockedPluginView,
} from '@omne-harness/plugin-protocol'

export interface TargetTenantPrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: string,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
}

export type SourceFile = PackageFile & Readonly<{ bytes: number }>

export type SourcePlugin = Omit<Offered, 'files'> &
  Readonly<{ manifestText: string; files: readonly SourceFile[] }>

export type FileAt = Readonly<{
  name: string
  version: string
  path: string
  offset: number
  limit: number
}>

export type SourceRead =
  | Readonly<{ kind: 'read'; part: Uint8Array; next: number | null; bytes: number }>
  | Readonly<{ kind: 'absent'; what: 'plugin' | 'file' }>
  | Readonly<{ kind: 'unavailable' }>

/** Who asks: a principal that acts for this tenant. The login was judged before a source is asked. */
export type Asker = Readonly<{ principal: Principal; tenant: string }>

/** Where the plugins to load come from. What it offers may differ by who asks. */
export interface PluginSource {
  list(
    asker: Asker,
  ): Promise<
    Readonly<{ kind: 'read'; offered: readonly SourcePlugin[] }> | Readonly<{ kind: 'unavailable' }>
  >
  read(asker: Asker, at: FileAt): Promise<SourceRead>
  /** Calls the listener when what it offers this tenant may have changed; returns the function that stops it. */
  subscribe(tenant: string, listener: () => void): () => void
}

export type LoadReport = Readonly<{
  name: string
  version: string
  state: 'loaded' | 'failed' | 'held'
  reason: string | null
  waiting?: readonly string[]
  refused?: readonly PluginRefusal[]
  notCarried?: readonly Readonly<{ point: string; key: string; id?: string }>[]
  elsewhere?: readonly Readonly<{ point: string; key: string; id?: string }>[]
  /** What went wrong after it was loaded: drawing, an event, a port. The newest first, at most twenty. */
  failures?: readonly PluginFailure[]
}>

export type PluginFailure = Readonly<{
  point: string
  key: string
  id: string
  moment: 'load' | 'call' | 'return' | 'draw' | 'event' | 'port'
  when: string
  says: string
}>

export type ClientReport = Readonly<{
  plugins: readonly LoadReport[]
  points: readonly ReportedPoint[]
  parts: readonly Readonly<{
    name: string
    label: string
    summary: string
    depths: readonly ('tokens' | 'style' | 'render')[]
    within: string | null
  }>[]
  handed?: readonly string[]
  entries?: readonly Readonly<{ name: string; kind: HandedEntry['kind']; says: string }>[]
  runtime?: string
  ports?: readonly ReportedPort[]
  form?: string
}>

export type ReportedClient = ClientReport & Readonly<{ client: string }>

export interface PluginReports {
  /** Keeps what a client that is there tells; of one that is not there it keeps nothing and says so. */
  record(tenant: string, client: string, report: ClientReport): 'kept' | 'absent'
  /** The client is there from now until the answer is called; when it is there no more, what it reported is dropped. */
  present(tenant: string, client: string): () => void
  reportsOf(tenant: string): readonly ReportedClient[]
}

export type KeptAmount = Readonly<{ entries: number; bytes: number; updated: number | null }>
export type KeptAnswer<T> =
  | Readonly<{ kind: 'done'; value: T }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'unknown' }>

export interface KeptData {
  describe(asker: Asker, name: string): Promise<KeptAnswer<KeptAmount>>
  clear(asker: Asker, name: string): Promise<KeptAnswer<Readonly<{ deleted: number }>>>
}

type StandsNow = Extract<
  AnswerOf<PluginProtocol['operations']['install-stock']>,
  { outcome: 'succeeded' }
>['body']['now']

export type StockAnswer =
  | Readonly<{ kind: 'installed'; version: string; recalled: boolean; now: StandsNow }>
  | Readonly<{ kind: 'unchanged'; version: string; now: 'enabled' | 'disabled' }>
  | Readonly<{ kind: 'differs'; held: string; stocked: string }>
  | Readonly<{ kind: 'other-version'; stocked: string }>
  | Readonly<{ kind: 'invalid'; reason: string }>
  | Readonly<{
      kind:
        | 'not-stocked'
        | 'denied'
        | 'unavailable'
        | 'unknown-category'
        | 'conflict'
        | 'operation-conflict'
        | 'unknown'
    }>

export interface PluginStock {
  find(
    asker: Asker,
    asked: Readonly<{ point?: string | undefined; key?: string | undefined }>,
  ): Promise<
    | Readonly<{ kind: 'read'; plugins: readonly StockedPluginView[] }>
    | Readonly<{ kind: 'denied' | 'unavailable' }>
  >
  install(
    asker: Asker,
    asked: Readonly<{ operationId: string; name: string; version: string; replace: boolean }>,
  ): Promise<StockAnswer>
}

export type PointsQuestion = Parameters<
  AccessContribution<PluginProtocol>['operations']['ask-points']
>[1]
export type Said =
  | Readonly<{ kind: 'said' | 'refused'; text: string }>
  | Readonly<{ kind: 'unavailable' }>

/** Answers what an author asks of the extension trees of a tenant, in the words the agents of that tenant get. */
export interface PointQuestions {
  ask(asker: Asker, asked: Pick<PointsQuestion, 'command' | 'params'>): Promise<Said>
}

export type OperatorRowStanding = Readonly<{
  state: 'absent' | 'added' | 'other'
  running: 'yes' | 'no' | null
  detail: string | null
}>

export type AgreedRow = Readonly<{
  id: string
  pin: string
  requires: readonly string[]
  files: readonly Readonly<{ path: string; bytes: Uint8Array }>[]
}>

export type RowChange =
  | Readonly<{ kind: 'done'; standing: OperatorRowStanding }>
  | Readonly<{ kind: 'refused'; reason: string; detail: string }>
  | Readonly<{ kind: 'unavailable' }>

export interface OperatorRows {
  here(): 'consent' | 'operator'
  standing(id: string, pin: string): Promise<OperatorRowStanding>
  add(row: AgreedRow): Promise<RowChange>
  remove(id: string, pin: string): Promise<RowChange>
}
