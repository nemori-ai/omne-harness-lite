import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { Tone } from '@omne-harness/ui-kit'

type Client = ClientOf<ScheduleProtocol>
type Operations = ScheduleProtocol['operations']
export type Succeeded<K extends keyof Operations> = Extract<
  Awaited<ReturnType<Client[K]>>,
  { outcome: 'succeeded' }
>['body']
export type ScheduleCard = Succeeded<'list-schedules'>['items'][number]
export type ScheduleDetail = Succeeded<'read-schedule'>
export type Upcoming = Succeeded<'preview'>['upcoming'][number]

export const CONTROL_WORDS: Readonly<Record<ScheduleCard['control'], string>> = {
  draft: '草稿',
  active: '生效',
  paused: '暂停',
  stopped: '已停止',
  exhausted: '已到期',
  discarded: '已丢弃',
  superseded: '已被取代',
}

/** The controls after which a schedule never runs again. */
export const ENDED: ReadonlySet<ScheduleCard['control']> = new Set([
  'stopped',
  'exhausted',
  'discarded',
  'superseded',
])

const STANDING_WORDS: Readonly<Record<Exclude<ScheduleCard['standing'], 'ready'>, string>> = {
  blocked: '暂时受阻',
  terminallyInvalidated: '永久失效',
}

export function authorText(author: Exclude<ScheduleCard['author'], { kind: 'agent' }>): string {
  return author.kind === 'human' ? '你' : '系统'
}

const AUTHORED: Readonly<Record<ScheduleCard['author']['kind'], string>> = {
  human: '你建的日程',
  agent: 'agent 建的日程',
  system: '系统的日程',
}

export const scheduleName = (schedule: Pick<ScheduleCard, 'label' | 'author'>): string =>
  schedule.label ?? AUTHORED[schedule.author.kind]

const NAME_LENGTH = 15
/** A session as a person knows it: 会话「its title」, cut when long, or 一个会话 while its title cannot be read; never its reference. */
export function sessionText(title: string | null | undefined): string {
  if (title === null || title === undefined || title === '') return '一个会话'
  const points = [...title]
  return `会话「${points.length <= NAME_LENGTH ? title : `${points.slice(0, NAME_LENGTH).join('')}…`}」`
}

/** A local date-time of the tenant's zone, as a person reads it: `2026-11-30 17:00`. */
export function localText(local: string): string {
  return local.replace('T', ' ').replace(/:00$/, '')
}

export function nextText(
  schedule: Pick<ScheduleCard, 'control' | 'standing' | 'next'>,
): string | undefined {
  if (schedule.control !== 'active' || schedule.standing !== 'ready') return undefined
  return schedule.next === null ? '没有下一次' : localText(schedule.next.local)
}

/** What a preview without a time says: there is no next one only when it was worked out to the end. */
export const noTimeText = (complete: boolean): string =>
  complete ? '没有下一次。' : '这次没算出下一次，稍后再试。'

/** Why a schedule has no planned times; one in effect has them, so nothing to say. */
export function unplannedText(control: ScheduleCard['control']): string | undefined {
  if (control === 'active') return undefined
  if (control === 'draft') return '草稿还没生效，不会到点。'
  if (control === 'paused') return '暂停中，恢复之前不会到点。'
  return `${CONTROL_WORDS[control]}，不会再到点。`
}

const ARCHIVE_TARGET = /^([^:]+):(.+)\.[^.:]+:([^:]+)$/u
export function archivePlace(target: string): string {
  const [, , member, name] = ARCHIVE_TARGET.exec(target) ?? []
  return member === undefined || name === undefined ? target : `「${member}」的 ${name}`
}
export const archiveDrb = (target: string): string | undefined => ARCHIVE_TARGET.exec(target)?.[1]

/** What a schedule says of itself when it is not the normal one, in effect and able to run on time: the word its
 * row and its record both write, and the tone the record gives it. */
export type StateNote = Readonly<{
  word: string
  tone: Extract<Tone, 'neutral' | 'caution' | 'danger'>
}>

export function stateNote(
  schedule: Pick<ScheduleCard, 'control' | 'standing'>,
): StateNote | undefined {
  if (schedule.control !== 'active')
    return { word: CONTROL_WORDS[schedule.control], tone: 'neutral' }
  if (schedule.standing === 'blocked') return { word: STANDING_WORDS.blocked, tone: 'caution' }
  if (schedule.standing === 'terminallyInvalidated')
    return { word: STANDING_WORDS.terminallyInvalidated, tone: 'danger' }
  return undefined
}
