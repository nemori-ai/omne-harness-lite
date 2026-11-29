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
/** A version installed from the server is named `<name>-<12 of its digest>`; one from the command line `page-<…>`. */
export function shortName(version: string): string {
  const [, label, digest] = /^(.+)-([0-9a-f]{12})$/u.exec(version) ?? []
  if (label === undefined || digest === undefined) return version.slice(0, 6)
  return label === 'page' ? digest.slice(0, 6) : label
}

const named = (version: string): string =>
  version === BUILTIN_PAGE ? '自带版本' : `版本 ${shortName(version)}`

const REFUSALS: Readonly<Record<string, string>> = {
  'manifest-missing': '没有清单',
  'manifest-invalid': '清单读不成',
  'signature-missing': '没有签名，没装',
  'signature-invalid': '签名不对，没装',
  'digest-mismatch': '文件被改过',
  'file-missing': '缺文件',
  'unlisted-file': '多了文件',
  'load-failed': '试起时没加载',
  'renderer-gone': '试起时倒下了',
  'not-mounted': '试起时没显示',
}

export type PageNoticeText = Readonly<{ title: string; body?: string; tone: 'info' | 'attention' }>

/** What the person reads: what happened to the page and which version is in use now. The log has the rest. */
export function pageNoticeText(notice: PageNotice): PageNoticeText {
  const why = (reason: string): string => REFUSALS[reason] ?? reason
  if (notice.kind === 'switched') return { tone: 'info', title: `页面已换到${named(notice.to)}` }
  if (notice.kind === 'fell' || notice.kind === 'back') {
    const title = `页面${notice.kind === 'fell' ? '退回' : '回到'}${named(notice.to)}`
    return { tone: 'attention', title, body: `停掉 ${shortName(notice.from)}` }
  }
  if (notice.kind === 'ask') return { tone: 'info', title: '界面有新的一版', body: notice.note }
  if (notice.kind === 'unusable')
    return { tone: 'attention', title: '页面这次用自带版本', body: why(notice.reason) }
  return { tone: 'attention', title: '新版页面没换上', body: why(notice.reason) }
}
