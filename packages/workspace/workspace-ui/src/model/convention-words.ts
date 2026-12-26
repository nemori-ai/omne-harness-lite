import type { ClientOf } from '@omne-harness/sdk/core'
import type {
  WorkspaceConventionHereBody,
  WorkspaceProtocol,
} from '@omne-harness/workspace-protocol'
import { noRoomWords, NO_WRITING, writeRefusal } from './words.ts'

type Declared = Awaited<ReturnType<ClientOf<WorkspaceProtocol>['declare-convention']>>
type NotCommitted = Extract<Declared, { outcome: 'not-committed' }>['body']
type NotInstalled = Extract<NotCommitted, { why: 'not-installed' }>
export type Because = Extract<NotCommitted, { why: 'not-declared' }>['because']
type Plugin = Readonly<{ plugin: string }> | null

export type DeclaredWhere = 'shared' | 'local'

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
export function notDeclaredWords(because: Because, installed: Plugin): string {
  const kept = installed === null ? '没有记下' : `「${installed.plugin}」装上了，但没有记下`
  switch (because.kind) {
    case 'conflict':
      return `${kept}：别的程序正在改 .omne/workspace.json，再点一次。`
    case 'unreadable':
      return `${kept}：${because.file} 读不懂，没有动它。先把它改对，再点一次。`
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
export const canGoLocal = (because: Because): boolean =>
  because.kind === 'overridden' || (because.kind === 'refused' && OF_THE_FILE.has(because.reason))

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

export const unreadableWords = ({ file }: Readonly<{ file: string }>): string =>
  `${file} 读不懂，所有目录都照普通样子显示。`
