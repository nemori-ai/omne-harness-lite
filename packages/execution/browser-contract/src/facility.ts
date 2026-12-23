import type { TabHold } from './hold.ts'
import {
  describeFacility,
  type FacilityDescriptor,
  type FacilityRequest,
  type FacilityResult,
} from '@omne-harness/execution-environment-contract'
import type { FillValue } from '@omne-harness/tool-contract'

/** Carries the generation of the browser process: a tab of a process that is gone answers `closed`. */
export type BrowserTabId = string
/** One element of one document of one tab; stale once that document is replaced or the element leaves it. */
export type ElementRef = string

export type BrowserTarget =
  | { readonly by: 'ref'; readonly ref: ElementRef }
  | { readonly by: 'name'; readonly role: string; readonly name: string }
  | { readonly by: 'point'; readonly x: number; readonly y: number }

export type { FillValue }

export type SignInFieldName = 'username' | 'password'
export type SignInFacts =
  | { readonly kind: 'none'; readonly tab: BrowserTabId; readonly url: string }
  | {
      readonly kind: 'form'
      readonly tab: BrowserTabId
      readonly origin: string
      readonly fields: readonly { readonly name: SignInFieldName; readonly ref: ElementRef }[]
      readonly submit: ElementRef | null
      readonly rememberedFailed: boolean
    }

const ACCOUNT_NAME =
  /user|e-?mail|login|account|phone|identifiant|courriel|adresse|логин|почт|телефон|بريد|مستخدم|هاتف|メール|ユーザー|社員|아이디|이메일|사번|전화|用户|账号|帳號|邮箱|郵箱|手机|手機/iu
export function signInFieldOf(input: {
  readonly password: boolean
  readonly name: string
}): SignInFieldName | undefined {
  if (input.password) return 'password'
  return ACCOUNT_NAME.test(input.name) ? 'username' : undefined
}
const SUBMIT_NAME =
  /sign ?in|log ?in|continue|next|submit|connecter|connexion|continuer|suivant|войти|вход|далее|продолж|دخول|تسجيل|متابعة|التالي|ログイン|サインイン|次へ|続行|로그인|다음|계속|登录|登入|下一步|继续|提交/iu
export const isSignInSubmit = (name: string): boolean => SUBMIT_NAME.test(name)

export type ScrollDirection = 'up' | 'down' | 'top' | 'bottom'

export type BrowserStep =
  | { readonly do: 'click'; readonly on: BrowserTarget }
  | { readonly do: 'hover'; readonly on: BrowserTarget }
  | { readonly do: 'fill'; readonly on: BrowserTarget; readonly value: FillValue }
  | { readonly do: 'select'; readonly on: BrowserTarget; readonly option: string }
  | { readonly do: 'press'; readonly key: string }
  | { readonly do: 'wait'; readonly text: string }
  | { readonly do: 'scroll'; readonly direction?: ScrollDirection; readonly on?: BrowserTarget }

export type StepRefusal =
  | 'not-found'
  | 'ambiguous'
  | 'stale'
  | 'obscured'
  | 'disabled'
  | 'unsuitable'
  | 'not-appeared'
  | 'moved'
  | 'wrong-destination'
  | 'no-secret'
  | 'no-shot'
  | 'off-shot'
  | 'stopped'

export type OutlineItem = {
  readonly ref: ElementRef
  readonly role: string
  readonly name: string
  readonly states: readonly string[]
}

export type StepOutcome =
  | { readonly kind: 'done' }
  | {
      readonly kind: 'refused'
      readonly reason: StepRefusal
      readonly candidates: readonly OutlineItem[]
    }
  | { readonly kind: 'unknown' }

export type PageEvent =
  | { readonly kind: 'navigated'; readonly url: string }
  | { readonly kind: 'window-refused'; readonly url: string }
  | { readonly kind: 'download-refused'; readonly url: string }
  | { readonly kind: 'dialog-closed'; readonly message: string }
  | { readonly kind: 'permission-refused'; readonly permission: string }
  | { readonly kind: 'copy-refused' }
  | { readonly kind: 'chooser-refused' }
  | { readonly kind: 'person-used' }

export type PageChallenge = 'turnstile' | 'recaptcha' | 'hcaptcha'

export type PageViewport = {
  readonly y: number
  readonly height: number
  readonly totalHeight: number
}

export type PageBrief = {
  readonly tab: BrowserTabId
  readonly url: string
  readonly title: string
  readonly outline: readonly OutlineItem[]
  readonly more: number
  readonly events: readonly PageEvent[]
  readonly challenge: PageChallenge | null
  /** The person has the tab or locked it: the page was not read. */
  readonly stopped?: true
  readonly viewport?: PageViewport
}

export type Matches = {
  readonly tab: BrowserTabId
  readonly items: readonly OutlineItem[]
  readonly more: number
}

/** One line of a structure read: the fields its text line is rendered from. */
export type ReadNode = {
  readonly ref: ElementRef | null
  readonly role: string
  readonly name: string
  readonly value: string | null
  readonly states: readonly string[]
  readonly depth: number
}

export type ReadPage = {
  readonly tab: BrowserTabId
  readonly what: 'text' | 'structure'
  readonly content: string
  readonly cursor: string | null
  /** The nodes whose lines this part holds; only for a structure read. */
  readonly nodes?: readonly ReadNode[]
}

export type ActReport = {
  readonly tab: BrowserTabId
  readonly url: string
  readonly title: string
  readonly outcomes: readonly StepOutcome[]
  readonly appeared: readonly OutlineItem[]
  readonly gone: number
  readonly events: readonly PageEvent[]
  readonly challenge: PageChallenge | null
  readonly canvas: boolean
  readonly unchanged: boolean
  /** The person stopped it: what is told here was known before, the page was not read again. */
  readonly stopped?: true
  readonly viewport?: PageViewport
  readonly textChanges?: readonly string[]
}

export type PageFrame = {
  readonly tab: BrowserTabId
  readonly image: {
    readonly width: number
    readonly height: number
    readonly mediaType: 'image/png'
    readonly bytes: Uint8Array
  }
  readonly takenAt: string
}

export type TabInfo = {
  readonly tab: BrowserTabId
  readonly url: string
  readonly title: string
  readonly hold: TabHold
}

export type BrowserDestination =
  | { readonly url: string }
  | { readonly go: 'back' | 'forward' | 'reload' }

export type BrowserIdentity = 'session' | 'tenant'

/** What every observation shows in place of the value of a password field. */
export const PASSWORD_MASK = '[password]'

export interface BrowserFacility<P> {
  open(
    request: FacilityRequest<P> & {
      readonly tab: BrowserTabId | null
      readonly destination: BrowserDestination
      readonly identity?: BrowserIdentity
    },
  ): Promise<FacilityResult<PageBrief>>
  find(
    request: FacilityRequest<P> & {
      readonly tab: BrowserTabId
      readonly query: string
      readonly role: string | null
    },
  ): Promise<FacilityResult<Matches>>
  read(
    request: FacilityRequest<P> & {
      readonly tab: BrowserTabId
      readonly what: 'text' | 'structure'
      readonly scope: ElementRef | null
      readonly cursor: string | null
      /** Characters to read at most; the default is the policy's readChars, larger values stop at readCharsMax. */
      readonly limit?: number
    },
  ): Promise<FacilityResult<ReadPage>>
  act(
    request: FacilityRequest<P> & {
      readonly tab: BrowserTabId
      readonly steps: readonly BrowserStep[]
      readonly expect?: string
    },
  ): Promise<FacilityResult<ActReport>>
  shot(
    request: FacilityRequest<P> & {
      readonly tab: BrowserTabId
      readonly scope: ElementRef | null
      readonly longSide: number
    },
  ): Promise<FacilityResult<PageFrame>>
  tabs(
    request: FacilityRequest<P> & { readonly close: BrowserTabId | null },
  ): Promise<FacilityResult<readonly TabInfo[]>>
  give(
    request: FacilityRequest<P> & {
      readonly tab: BrowserTabId
      readonly token: string
      /** How long nobody may touch the tab before it goes back, unless it is locked; null: never. */
      readonly returnAfterMs: number | null
    },
  ): Promise<FacilityResult<PageBrief>>
  takeBack(
    request: FacilityRequest<P> & {
      readonly tab: BrowserTabId
      readonly token: string
      /** The person answered the card; otherwise the card is dead, and a locked tab stays. */
      readonly answered: boolean
    },
  ): Promise<FacilityResult<PageBrief>>
  signInFacts(
    request: FacilityRequest<P> & { readonly tab: BrowserTabId },
  ): Promise<FacilityResult<SignInFacts>>
}

declare module '@omne-harness/execution-environment-contract' {
  interface EnvironmentFacilities {
    browser: BrowserFacility<unknown>
  }
}

export const browserFacility: FacilityDescriptor<'browser'> = describeFacility('browser', {
  open: 'guarded',
  find: 'guarded',
  read: 'guarded',
  act: 'guarded',
  shot: 'guarded',
  tabs: 'guarded',
  give: 'guarded',
  takeBack: 'guarded',
  signInFacts: 'guarded',
})
