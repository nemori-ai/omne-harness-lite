import type { Contract, DeclaredShape, Effect } from '@omne-harness/dynamis'
import type { PartClosed } from './part.ts'
import type { ClientPortMethod } from './plugin-points.ts'
export type LoginCredentials = Readonly<{ loginIdentifier: string; credential: string }>

export type LoginResult = 'signed-in' | 'auth-failed' | 'rejected' | 'unknown' | 'unavailable'

export type LogoutResult = 'signed-out' | 'unknown'

export type ShellLoginState = 'signed-out' | 'signing-in' | 'signed-in' | 'signing-out'

export interface ShellLogin {
  state(): ShellLoginState
  subscribe(listener: (state: ShellLoginState) => void): () => void
  login(credentials: LoginCredentials): Promise<LoginResult>
  logout(): Promise<LogoutResult>
}

export interface ScopeSource {
  get(): string | undefined
  set(scope: string | undefined): void
  subscribe(listener: (scope: string | undefined) => void): () => void
}

/** A scope a module opened under itself: `by` is the name its entries carry on the registry. */
export type Hosted = Readonly<{
  by: string
  dispose(): Promise<void>
  /** How each item this scope put stands now: in effect, or why not. */
  effects(): readonly Effect[]
}>

/** What did not come up: a module that threw while it started, or what a module holds back and says so. */
export type Fallen = Readonly<{ name: string; why: 'threw' | 'held'; label?: string }>

export type DrawnAt = Readonly<{ point: string; key: string; id?: string }>

export const FELL_BACK = 'a drawing that threw'

export type TroubleMoment = 'draw' | 'event'

/** Something the host could not read in an item it drew: where in the item, what was there, and what it takes and drew instead. It names the place, not who put it. */
export type Trouble = Readonly<{
  point: string
  key: string
  id: string
  at: readonly (string | number)[]
  given: string
  allows: string
  moment?: TroubleMoment
}>

/** What the tree of the interface has now, for whoever tells it on: its points, its parts, and what it could not read. */
export type Described = Readonly<{
  points: readonly Readonly<{
    name: string
    summary: string
    contract: Contract
    /** The names the data of an item may use where the set is closed, each with its value now. */
    dataKeys?: readonly Readonly<{ name: string; now: string | null }>[]
    form?: Readonly<{ takes: DeclaredShape; example: string }>
  }>[]
  parts: readonly Readonly<{
    name: string
    label: string
    summary: string
    depths: readonly ('tokens' | 'style' | 'render')[]
    within: string | null
    closed?: PartClosed
  }>[]
  ports?: readonly Readonly<{
    key: string
    methods: Readonly<Record<string, ClientPortMethod>>
    example?: string
  }>[]
  troubles: readonly Trouble[]
}>

export type LentEntry = Readonly<{
  name: string
  kind: 'part' | 'function' | 'value' | 'type' | 'object'
  says: string
}>

export const LENT_ENTRIES: readonly LentEntry[] = Object.freeze([
  Object.freeze({
    name: 'shell',
    kind: 'object' as const,
    says: 'the shell a guest may use: go to a page, say one line, read the tenant being shown, and ask why a protocol does not answer',
  }),
  Object.freeze({
    name: 'shell.navigate',
    kind: 'function' as const,
    says: '(page: string, subject?: string) => void — go to a page of the application',
  }),
  Object.freeze({
    name: 'shell.toast',
    kind: 'function' as const,
    says: '(toast: { id: string; tone: "info" | "attention"; title: string; body?: string; action?: { label: string; page: string; subject?: string } }) => void — show a short notice with title (and optional body/action) to the person',
  }),
  Object.freeze({
    name: 'shell.scope',
    kind: 'object' as const,
    says: 'the tenant this interface is showing: get(), subscribe(listener)',
  }),
  Object.freeze({
    name: 'shell.standing',
    kind: 'function' as const,
    says: '(need: "<protocol>/v<major>") => { kind: "open" | "absent" | "conflict" } | { kind: "other-major"; served: number[] } | undefined — why a protocol named in needs answers unavailable at this moment; just after connecting it is absent too, so wait a little before asking; undefined for one not named in needs',
  }),
  Object.freeze({
    name: 'ports',
    kind: 'object' as const,
    says: 'the ports this guest named in needs, each one made for it alone',
  }),
  Object.freeze({
    name: 'files',
    kind: 'object' as const,
    says: 'the files it was published with: url(path) gives an address its code may fetch',
  }),
])
