import { plainOf } from './jobs.ts'

export type WorkKind = 'reminder' | 'agent'
export type WhenKind = 'once' | 'daily' | 'weekly' | 'cron'
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

/** What the form holds: the fields `Schedules` writes into a definition, as a person fills them in. */
export type Filled = Readonly<{
  name: string
  work: WorkKind
  title: string
  body: string
  task: string
  when: WhenKind
  date: string
  time: string
  weekdays: readonly Weekday[]
  cron: string
  limit: string
}>

export type FormField = 'name' | 'body' | 'task' | 'date' | 'time' | 'weekdays' | 'cron' | 'limit'

type Plain = Readonly<Record<string, unknown>>
export type Built = Readonly<{ definition: Plain }> | Readonly<{ missing: FormField }>

export const CRITERION = '要做的事做完了'
export const BLANK: Filled = {
  name: '',
  work: 'reminder',
  title: '',
  body: '',
  task: '',
  when: 'daily',
  date: '',
  time: '09:00',
  weekdays: [1],
  cron: '',
  limit: '',
}

const record = (value: unknown): Plain | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Plain)
    : undefined
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const pad = (value: string): string => value.padStart(2, '0')

const DAILY = /^(\d{1,2}) (\d{1,2}) \* \* \*$/u
const WEEKLY = /^(\d{1,2}) (\d{1,2}) \* \* ([0-7](?:,[0-7])*)$/u

export function whenOf(
  recurrence: Readonly<Record<string, unknown>>,
): Pick<Filled, 'when' | 'date' | 'time' | 'weekdays' | 'cron'> | undefined {
  if (recurrence['kind'] === 'once') {
    const at = text(recurrence['localAt'])
    return { when: 'once', date: at.slice(0, 10), time: at.slice(11, 16), weekdays: [1], cron: '' }
  }
  if (recurrence['kind'] !== 'cron') return undefined
  const expression = text(recurrence['expression']).trim()
  const daily = DAILY.exec(expression)
  const weekly = WEEKLY.exec(expression)
  const matched = daily ?? weekly
  if (matched === null)
    return { when: 'cron', date: '', time: BLANK.time, weekdays: [1], cron: expression }
  const time = `${pad(matched[2] ?? '')}:${pad(matched[1] ?? '')}`
  if (weekly === null) return { when: 'daily', date: '', time, weekdays: [1], cron: '' }
  const days = (weekly[3] ?? '').split(',').map(day => (day === '0' ? 7 : Number(day)) as Weekday)
  return {
    when: 'weekly',
    date: '',
    time,
    weekdays: [...new Set(days)].sort((a, b) => a - b),
    cron: '',
  }
}

/** The form a saved definition fills in; none when it holds what the form cannot write: a program, or a rule other than once or cron. */
export function filledOf(definition: unknown): Filled | undefined {
  const saved = record(plainOf(definition))
  const purpose = record(saved?.['purpose'])
  const recurrence = record(saved?.['recurrence'])
  if (saved === undefined || purpose === undefined || recurrence === undefined) return undefined
  const when = whenOf(recurrence)
  const work = record(purpose['work'])
  const agent = purpose['kind'] === 'execution' && work?.['kind'] === 'agent'
  if (when === undefined || (purpose['kind'] !== 'reminder' && !agent)) return undefined
  const content = record(purpose['content'])
  const limit = record(saved['limits'])?.['jobLimit']
  return {
    ...BLANK,
    ...when,
    name: text(saved['label']),
    work: agent ? 'agent' : 'reminder',
    title: text(content?.['title']),
    body: text(content?.['body']),
    task: text(record(work?.['instruction'])?.['purpose']),
    limit: typeof limit === 'number' ? String(limit) : '',
  }
}

function recurrenceOf(filled: Filled, begin: string): Plain | FormField {
  if (filled.when !== 'cron' && filled.time === '') return 'time'
  const [hour = '', minute = ''] = filled.time.split(':')
  const at = `${Number(minute)} ${Number(hour)}`
  const bounded = { begin, until: null }
  switch (filled.when) {
    case 'once':
      return filled.date === ''
        ? 'date'
        : { kind: 'once', localAt: `${filled.date}T${filled.time}:00` }
    case 'daily':
      return { kind: 'cron', expression: `${at} * * *`, ...bounded }
    case 'weekly': {
      if (filled.weekdays.length === 0) return 'weekdays'
      const days = filled.weekdays.map(day => day % 7).sort((a, b) => a - b)
      return { kind: 'cron', expression: `${at} * * ${days.join(',')}`, ...bounded }
    }
    case 'cron':
      return filled.cron.trim() === ''
        ? 'cron'
        : { kind: 'cron', expression: filled.cron.trim(), ...bounded }
  }
}

function purposeOf(filled: Filled, base: Plain | undefined): Plain | FormField {
  const once = filled.when === 'once'
  if (filled.work === 'reminder') {
    if (filled.body.trim() === '') return 'body'
    const content = { title: filled.title === '' ? null : filled.title, body: filled.body }
    return base?.['kind'] === 'reminder'
      ? { ...base, content }
      : { kind: 'reminder', content, admissionPolicy: 'reminder-window-v1', overlap: 'skip' }
  }
  if (filled.task.trim() === '') return 'task'
  const work = record(base?.['work'])
  const misfire = once ? (record(base?.['misfire']) ?? { kind: 'lapse' }) : null
  if (base?.['kind'] === 'execution' && work?.['kind'] === 'agent') {
    const instruction = { ...record(work['instruction']), purpose: filled.task }
    return { ...base, misfire, work: { ...work, instruction } }
  }
  const instruction = {
    purpose: filled.task,
    criteria: [{ statement: CRITERION, evidence: { kind: 'activity' } }],
  }
  return {
    kind: 'execution',
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'skip',
    misfire,
    work: { kind: 'agent', instruction, session: { mode: 'new' } },
  }
}

const LIMIT = /^[0-9]+$/u

/** The definition the form writes over the one it edits, or over none for a new schedule: the server judges it, the form only says what is not filled in yet. A cron rule begins on `begin` unless the edited one had its own. */
export function definitionOf(filled: Filled, begin: string, base?: unknown): Built {
  const saved = record(plainOf(base ?? { kind: 'null' }))
  if (filled.name.trim() === '') return { missing: 'name' }
  const purpose = purposeOf(filled, record(saved?.['purpose']))
  if (typeof purpose === 'string') return { missing: purpose }
  const kept = text(record(saved?.['recurrence'])?.['begin'])
  const recurrence = recurrenceOf(filled, kept === '' ? begin : kept)
  if (typeof recurrence === 'string') return { missing: recurrence }
  const once = filled.when === 'once'
  const limit = filled.limit.trim()
  if (!once && limit !== '' && !LIMIT.test(limit)) return { missing: 'limit' }
  const limits = record(saved?.['limits'])
  return {
    definition: {
      label: filled.name,
      recurrence,
      limits: {
        eligibleLimit: once ? null : (limits?.['eligibleLimit'] ?? null),
        jobLimit: once || limit === '' ? null : Number(limit),
        excludeDates: limits?.['excludeDates'] ?? [],
      },
      binding: saved?.['binding'] ?? { kind: 'followUserEnvironment' },
      calendarOverlay: once ? null : (saved?.['calendarOverlay'] ?? null),
      purpose,
    },
  }
}

type Tree =
  | Readonly<{ kind: 'null' }>
  | Readonly<{ kind: 'boolean'; value: boolean }>
  | Readonly<{ kind: 'string'; value: string }>
  | Readonly<{ kind: 'number'; lexeme: string }>
  | Readonly<{ kind: 'array'; items: readonly Tree[] }>
  | Readonly<{ kind: 'object'; entries: readonly Readonly<{ key: string; value: Tree }>[] }>

/** A plain value as the protocol's JSON leaf carries it. */
export function treeOf(value: unknown): Tree {
  if (value === null || value === undefined) return { kind: 'null' }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(treeOf) }
  return {
    kind: 'object',
    entries: Object.entries(value as Plain).map(([key, item]) => ({ key, value: treeOf(item) })),
  }
}

/** The day before `now` in the zone of this machine, at midnight: a cron rule's start that no zone of the person puts after today. */
export function beginOf(now: Date): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map(String)
  return `${date[0]}-${pad(date[1] ?? '')}-${pad(date[2] ?? '')}T00:00:00`
}
