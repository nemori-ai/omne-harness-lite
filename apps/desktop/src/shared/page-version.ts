/** Answered by the main process: the version of the page that is served, and what the person is still to be told. */
export const DEVICE_PAGE_VERSION = '/device/page-version'
export const DEVICE_PAGE_VERSION_TOLD = '/device/page-version/told'
/** The person's answer to whether to switch to a new version: `{ version, choice: 'now' | 'later' }`. */
export const DEVICE_PAGE_VERSION_CHOOSE = '/device/page-version/choose'

export const BUILTIN_PAGE = 'builtin'
/** Dispatched on the window by the main process when it has something new to tell: the page then asks. */
export const PAGE_VERSION_EVENT = 'omne-page-version'

export type PageNotice =
  | Readonly<{ kind: 'switched'; to: string }>
  | Readonly<{ kind: 'refused'; reason: string; version?: string }>
  | Readonly<{ kind: 'fell'; from: string; to: string; falls: number }>
  | Readonly<{ kind: 'back'; from: string; to: string }>
  | Readonly<{
      kind: 'ask'
      version: string
      note: string
      publisher: string
      time: string
      commit: string
    }>
  | Readonly<{ kind: 'unusable'; from: string; reason: string }>

export type PageVersionAnswer = Readonly<{ version: string; notice: PageNotice | null }>

// The told note at home holds two short lines, about seventeen characters: each sentence fits them whole.
const files = '文件缺了或被改过'
const signature = '签名不可信'
const start = '打开时起不来'

/** What a refusal means to the person; a reason not here is for the log only. */
const REFUSALS: Readonly<Record<string, string>> = {
  'manifest-missing': files,
  'manifest-invalid': files,
  'digest-mismatch': files,
  'file-missing': files,
  'unlisted-file': files,
  'signature-missing': signature,
  'signature-invalid': signature,
  'load-failed': start,
  'renderer-gone': start,
  'not-mounted': start,
}

export type PageNoticeText = Readonly<{ title: string; body?: string; tone: 'info' | 'attention' }>

/** What the person reads: what happened to the interface and what is in use now. Versions and reasons in full are in the log. */
export function pageNoticeText(notice: PageNotice): PageNoticeText {
  const why = (reason: string): { body?: string } => {
    const said = REFUSALS[reason]
    return said === undefined ? {} : { body: said }
  }
  if (notice.kind === 'switched') return { tone: 'info', title: '界面换成了新的一版' }
  if (notice.kind === 'fell')
    return { tone: 'attention', title: '新的一版界面起不来', body: '已退回上一版' }
  if (notice.kind === 'back')
    return { tone: 'attention', title: '回到了上一版', body: '刚才那一版不会再换上' }
  if (notice.kind === 'ask') return { tone: 'info', title: '界面有新的一版', body: notice.note }
  if (notice.kind === 'unusable')
    return { tone: 'attention', title: '这次用自带的界面', ...why(notice.reason) }
  return { tone: 'attention', title: '新的一版没装上', ...why(notice.reason) }
}
