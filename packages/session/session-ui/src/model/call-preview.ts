import { isRecord, type Plain } from './plain.ts'

const MOST = 120
const firstLine = (text: string): string =>
  text.trimStart().split(/\r\n|[\r\n\u2028\u2029]/u)[0] ?? ''

function cut(text: string): string {
  const points = [...text]
  return points.length > MOST ? `${points.slice(0, MOST - 1).join('')}…` : text
}

/** What a call does, from its arguments as they stand: its command and the first words it was given. */
export function callPreview(args: Plain): string {
  if (!isRecord(args)) return ''
  const { command, intent: _, params, ...rest } = args
  const given = isRecord(params ?? null) ? (params as typeof rest) : rest
  const words = Object.values(given).find(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  )
  return [typeof command === 'string' ? command : '', cut(firstLine(words ?? ''))]
    .filter(part => part !== '')
    .join(' ')
}
