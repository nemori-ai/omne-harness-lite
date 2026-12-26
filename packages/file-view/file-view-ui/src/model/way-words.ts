import type { NotDrawn } from '@omne-harness/shell-contract'
import type { AsleepPlugin } from '../host.ts'
import type { NoteTone } from './file-words.ts'
import { sizeWords } from './size-words.ts'

const sentence = (text: string): string => text.replace(/[。.]$/u, '')

/** `「A」与「B」`. */
const named = (names: readonly string[]): string => names.map(name => `「${name}」`).join('与')

/** Those of them that are plugins, by name; the application itself takes no part in what is told of a plugin. */
const pluginsOf = (by: Extract<NotDrawn, { kind: 'conflict' }>['by']): readonly string[] =>
  by.flatMap(each => (each.kind === 'plugin' ? [each.name] : []))

export function asleepWords([first, ...more]: readonly AsleepPlugin[]): string | null {
  if (first === undefined) return null
  const others = more.length === 0 ? '' : `，另外还有 ${String(more.length)} 份也还没生效`
  const who = `能画它的 Plugin「${first.name}」`
  switch (first.kind) {
    case 'loading':
      return `${who}正在装${others}`
    case 'disabled':
      return `${who}停用了，启用之后就能画${others}`
    case 'failed':
      return `${who}没有装成${first.reason === null ? '，原因在「资产」里它那一页' : `：${sentence(first.reason)}`}${others}`
  }
}

export const tornWords = (by: Extract<NotDrawn, { kind: 'conflict' }>['by']): string =>
  `${named(pluginsOf(by))}带来的画法撞了名，停用其中一份才画得出`

export const unreadWords = (reason: string): string => `现在读不出有哪些画法：${sentence(reason)}`

export const NOT_YET = '还没有能画这种文件的 Plugin'

export const tooLargeWords = (bytes: number): string => `文件有 ${sizeWords(bytes)}，没有直接打开`

/** Why the way that was picked is not what is drawn. */
export function notDrawnWords(why: NotDrawn): string {
  switch (why.kind) {
    case 'absent':
      return '这种画法已经不在了'
    case 'conflict':
      return tornWords(why.by)
    case 'unavailable':
      return unreadWords(why.reason)
    case 'threw': {
      const whose = why.by.kind === 'plugin' ? `Plugin「${why.by.name}」的` : ''
      const reason = sentence(why.reason.trim())
      return `${whose}「${why.title}」画不出这个文件${reason === '' ? '' : `：${reason}`}`
    }
  }
}

export type WayNote = Readonly<{
  text: string
  tone: NoteTone
  action?: Readonly<{ label: string; onClick: () => void }>
}>
