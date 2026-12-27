import type { ClientOf } from '@omne-harness/sdk/core'
import type {
  WorkspaceConventionHereBody,
  WorkspaceConventionsBody,
  WorkspaceProtocol,
} from '@omne-harness/workspace-protocol'
import { noRoomWords, NO_WRITING, reasonWords, writeRefusal } from './words.ts'

type Declaration = Parameters<ClientOf<WorkspaceProtocol>['declare-convention']>[0]
/** What a press does, and to which of the two files. */
export type Doing = Readonly<Pick<Declaration, 'act' | 'into'>>
type Declared = Awaited<ReturnType<ClientOf<WorkspaceProtocol>['declare-convention']>>
type NotCommitted = Extract<Declared, { outcome: 'not-committed' }>['body']
type NotInstalled = Extract<NotCommitted, { why: 'not-installed' }>
export type Because = Extract<NotCommitted, { why: 'not-declared' }>['because']
type Plugin = Readonly<{ plugin: string }> | null

const FILE_OF = {
  shared: '.omne/workspace.json',
  local: '.omne.local/workspace.json',
} as const satisfies Record<Doing['into'], string>

export const NOT_DONE = {
  follow: '没有记下',
  withdraw: '没有拿掉',
  'not-here': '没有记下',
} as const satisfies Record<Doing['act'], string>

const NOT_INSTALLED: Readonly<Record<NotInstalled['reason'], (plugin: string) => string>> = {
  disabled: plugin => `「${plugin}」停用着。去资产里启用它，再点一次。`,
  'held-other': plugin => `你装着的「${plugin}」改过，或是另一版，没有动它。`,
  'other-version': plugin => `应用带的「${plugin}」刚换了一版，再点一次。`,
  'not-stocked': plugin => `应用没有带「${plugin}」。`,
  denied: plugin => `没有权限装「${plugin}」。`,
  refused: plugin => `「${plugin}」没有装上。`,
  unavailable: plugin => `「${plugin}」没有装上：服务暂时装不了，稍后再试。`,
}

export const notInstalledWords = ({ reason }: NotInstalled, from: Plugin): string =>
  `${NOT_INSTALLED[reason](from?.plugin ?? '它')}什么都没有记。`

const REFUSED: Readonly<Partial<Record<string, string>>> = {
  absent: '这个目录不在了',
  'not-a-directory': '它不是一个目录',
  'is-link': '它是一个链接，这里不跟进去',
  'asked-before': '再点一次',
  'no-access': NO_WRITING,
}

/** `installed`: the plugin that was installed for it, and stays. */
export function notDeclaredWords(
  because: Because,
  installed: Plugin,
  { act, into }: Doing,
): string {
  const left = NOT_DONE[act]
  const kept = installed === null ? left : `「${installed.plugin}」装上了，但${left}`
  switch (because.kind) {
    case 'conflict':
      return `${kept}：别的程序正在改 ${FILE_OF[into]}，再点一次。`
    case 'unreadable':
      return `${kept}：${because.file} 读不懂，没有动它。先把它改对，再点一次。`
    case 'file-refused':
      return `${kept}：${because.file} 没有读，${reasonWords(because.refused)}。`
    case 'not-editable':
      return `${kept}：${because.file} 的排法这里改不了，没有动它。可以打开它自己改。`
    case 'overridden':
      return `${kept}：这台机器上的 .omne.local/workspace.json 另有一句，它说了算。`
    case 'refused':
      return `${kept}：${REFUSED[because.reason] ?? writeRefusal(because.reason)}。`
    case 'full':
      return `${kept}：${noRoomWords(because.room)}。`
    case 'unavailable':
      return `${kept}：服务暂时写不了，再点一次。`
  }
}

const OF_THE_FILE: ReadonlySet<string> = new Set([
  'no-access',
  'through-link',
  'shared',
  'other-volume',
  'cannot-check-content',
])

/** Whether it could be written for this machine alone, when it could not be for all. */
export const canGoLocal = (because: Because, { into }: Doing): boolean =>
  into === 'shared' &&
  (because.kind === 'overridden' ||
    because.kind === 'not-editable' ||
    (because.kind === 'refused' && OF_THE_FILE.has(because.reason)))

/** It was taken out of one file, and the other says the same. */
export const stillFollowsWords = (title: string, into: Doing['into']): string =>
  `拿掉了一条。${FILE_OF[into]} 里也写着，所以还按「${title}」看。`

type Standing = WorkspaceConventionHereBody['standing']
export type Trouble = Exclude<Standing, { kind: 'in-effect' }>

const STOCKED: Readonly<
  Record<
    NonNullable<Extract<Standing, { kind: 'not-installed' }>['stocked']>['standing'],
    (title: string, plugin: string) => string
  >
> = {
  absent: title => `这里按「${title}」组织，还没有装能读它的 Plugin。`,
  held: (title, plugin) => `「${plugin}」装上了，正在起来。起来之后这里就按「${title}」看。`,
  disabled: (title, plugin) =>
    `这里按「${title}」组织，能读它的「${plugin}」停用着。去资产里启用它。`,
  other: (title, plugin) =>
    `这里按「${title}」组织。你装着的「${plugin}」改过，或是另一版，它不读这种目录。`,
}

/** Why a directory that is declared is not seen by its convention. */
export function troubleWords(convention: string, standing: Trouble): string {
  switch (standing.kind) {
    case 'not-installed':
      return standing.stocked === null
        ? `这里按 ${convention} 组织，还没有装能读它的 Plugin。`
        : STOCKED[standing.stocked.standing](standing.stocked.title, standing.stocked.plugin)
    case 'conflict':
      return `${standing.by.map(name => `「${name}」`).join('和')}都要读 ${convention}，说法不同，定不了按哪一份。停用其中一份。`
    case 'uninterpreted':
      return `现在读不到 ${convention} 该由谁来读，稍后会再读。`
  }
}

/** What a directory is called by its convention. */
export function titleOf(convention: string, standing: Standing): string {
  if (standing.kind === 'in-effect') return standing.title
  return (standing.kind === 'not-installed' ? standing.stocked?.title : undefined) ?? convention
}

export const tooManyWords = (untold: number): string =>
  `声明了太多目录，还有 ${String(untold)} 个没有看，照普通样子显示。`

export type UnreadableFile = Exclude<WorkspaceConventionsBody['declared'], { kind: 'read' }>

export const unreadableWords = (read: UnreadableFile): string =>
  `${read.file} ${read.kind === 'unreadable' ? '读不懂' : `没有读，${reasonWords(read.refused)}`}，所有目录都照普通样子显示。`
