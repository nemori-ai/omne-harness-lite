import { isRecord, type Plain } from './plain.ts'

/** What a call does. `lead`: its command, and the first words it was given when they name no file. `name`: the end of
 * the path it was given, which tells the file, after `place`; `whole` is all of that path. */
export type CallPreview = Readonly<{
  lead: string
  place: string
  name: string
  whole: string | null
}>

const MOST = 120
/** What of a longer name is always there to be seen: its end, that tells what kind of file it is too. */
const NAME_KEPT = 22

const firstLine = (text: string): string =>
  text.trimStart().split(/\r\n|[\r\n\u2028\u2029]/u)[0] ?? ''

function cut(text: string): string {
  const points = [...text]
  return points.length > MOST ? `${points.slice(0, MOST - 1).join('')}…` : text
}

const isSaid = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

/** The name of a session or the like: to a person it says nothing, so its beginning stands for it, and only for want of words. */
const IDENTIFIER = /^[0-9a-f]{32,}$/u

function firstWords(given: object): string {
  const said = Object.values(given).filter(isSaid)
  const words = said.find(text => !IDENTIFIER.test(text))
  return words ?? (said[0] === undefined ? '' : `${said[0].slice(0, 8)}…`)
}

/** From the arguments of a call as they stand. */
export function callPreview(args: Plain): CallPreview {
  const { command, intent: _, params, ...rest } = isRecord(args) ? args : {}
  const given = isRecord(params ?? null) ? (params as typeof rest) : rest
  const act = typeof command === 'string' ? command : ''
  const path = given['path']
  if (isSaid(path)) {
    const whole = firstLine(path)
    const end = [...(/[^\\/]*[\\/]?$/u.exec(whole)?.[0] ?? '')].slice(-NAME_KEPT).join('')
    return { lead: act, place: whole.slice(0, whole.length - end.length), name: end, whole }
  }
  const words = cut(firstLine(firstWords(given)))
  const lead = [act, words].filter(part => part !== '').join(' ')
  return { lead, place: '', name: '', whole: null }
}
