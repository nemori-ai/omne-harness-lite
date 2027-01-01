import { digestOf } from './evidence.ts'

/** The six options of a release card, a closed set; each answer has fixed effects. */
export const RELEASE_OPTIONS = [
  'deny-once',
  'allow-once',
  'allow-session',
  'deny-session',
  'allow-always',
  'deny-always',
] as const
export type ReleaseOption = (typeof RELEASE_OPTIONS)[number]

export type ReleaseCardRow = Readonly<{ label: string; value: string | readonly string[] }>

/** What the tool said this one call would do; absent when the tool gave no describe function. */
export type ReleaseCardDetail =
  | Readonly<{
      state: 'given'
      rows: readonly [ReleaseCardRow, ...ReleaseCardRow[]]
      typed?: Readonly<{ kind: string; value: string }>
    }>
  | Readonly<{ state: 'unavailable' }>

export type ReleaseCardLanding =
  | Readonly<{ kind: 'target'; key: string; name?: string }>
  | Readonly<{ kind: 'unread' }>

/** What the card is about: the action as the system resolved it, never text the model wrote. */
export type ReleaseCardAction = Readonly<{
  title?: string
  tool: string
  command: string | null
  preview: string
  gateTitle: string
  effectiveArguments: string
  session: string
  agent: string
  program?: true
  because?: string
  detail?: ReleaseCardDetail
  landing?: ReleaseCardLanding
  /** Its gate lets the card be answered outside the application. */
  outside?: true
}>

/** Which options the card offers now; one that cannot take effect is shown and not offered, unless it is `absent`. */
export type ReleaseOffer = Readonly<Record<ReleaseOption, boolean | 'absent'>>

export type ReleaseCardOption = Readonly<{
  id: ReleaseOption
  label: string
  scope: string
  offered: boolean
  /** The answer lasts beyond this one call. */
  lasting: boolean
  role: 'approve' | 'reject'
}>

export type ReleaseCard = Readonly<{
  title: string
  target: Readonly<{ tool: string; command: string | null; preview: string }>
  gateTitle: string
  arguments: Readonly<{ text: string; truncated: boolean; digest: string }>
  origin: Readonly<{ session: string; agent: string; program?: true }>
  because?: string
  detail?: ReleaseCardDetail
  answerableOutside?: true
  options: readonly [ReleaseCardOption, ...ReleaseCardOption[]]
}>

export const RELEASE_ARGUMENTS_LIMIT = 4096

const LABELS: Readonly<Record<ReleaseOption, string>> = {
  'deny-once': '本次不放行',
  'allow-once': '本次放行',
  'allow-session': '本会话放行',
  'deny-session': '本会话禁止',
  'allow-always': '始终放行',
  'deny-always': '始终禁止',
}

function scopeOf(option: ReleaseOption, gate: string, target: string | undefined): string {
  const at = target === undefined ? gate : `${gate}在 ${target} 上`
  const lasting = (pick: string) =>
    target === undefined
      ? `把${gate}在你的租户里设成${pick}，所有会话下一次起生效`
      : `把${at}设成${pick}，你的租户里所有会话下一次起生效`
  switch (option) {
    case 'deny-once':
      return '这一次调用不执行'
    case 'allow-once':
      return '只执行这一次调用，参数不变'
    case 'allow-session':
      return `这个会话里${at}不再问你；设置变了会重新问`
    case 'deny-session':
      return `这段对话里${at}不再执行，也不再问你；别的对话不变，在这段对话的「更多」里能改回`
    case 'allow-always':
      return lasting('自动')
    case 'deny-always':
      return lasting('禁止')
  }
}

function argumentsOf(text: string): ReleaseCard['arguments'] {
  const digest = digestOf(text)
  const bytes = new TextEncoder().encode(text)
  if (bytes.byteLength <= RELEASE_ARGUMENTS_LIMIT) return { text, truncated: false, digest }
  const cut = new TextDecoder()
    .decode(bytes.subarray(0, RELEASE_ARGUMENTS_LIMIT))
    .replace(/�$/u, '')
  return { text: cut, truncated: true, digest }
}

/** The content of a release card, made by the system from the action it judged. */
export function releaseCard(action: ReleaseCardAction, offer: ReleaseOffer): ReleaseCard {
  const target = { tool: action.tool, command: action.command, preview: action.preview }
  const call = action.command === null ? action.tool : `${action.tool} ${action.command}`
  const gate = `「${action.tool}：${action.gateTitle}」`
  const { landing } = action
  const landsOn = landing?.kind === 'target' ? (landing.name ?? landing.key) : undefined
  const unread = landing?.kind === 'unread'
  const optionOf = (id: ReleaseOption): ReleaseCardOption => {
    const lasting = id !== 'deny-once' && id !== 'allow-once'
    return {
      id,
      label: LABELS[id],
      scope: scopeOf(id, gate, landsOn),
      offered: offer[id] === true && !(lasting && unread),
      lasting,
      role: id.startsWith('deny') ? 'reject' : 'approve',
    }
  }
  const [first, ...rest] = RELEASE_OPTIONS.filter(id => offer[id] !== 'absent')
  if (first === undefined) throw new TypeError('a release card offers nothing')
  return {
    title: `${action.title ?? `要执行 ${call}`}，放行吗？`,
    target,
    gateTitle: action.gateTitle,
    arguments: argumentsOf(action.effectiveArguments),
    origin: {
      session: action.session,
      agent: action.agent,
      ...(action.program === undefined ? {} : { program: true as const }),
    },
    ...(action.because === undefined ? {} : { because: action.because }),
    ...(action.detail === undefined ? {} : { detail: action.detail }),
    ...(action.outside === true ? { answerableOutside: true as const } : {}),
    options: [optionOf(first), ...rest.map(optionOf)],
  }
}
