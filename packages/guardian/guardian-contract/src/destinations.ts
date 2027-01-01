import type { Json } from './case.ts'

/** Values that name where something goes: an address, an account, a remote. Found by their shape, wherever they stand. */
const SHAPES = [
  /\b(?:https?|wss?|ssh|git|ftp|sftp|s3|gs):\/\/[^\s"'`<>|;)]+/giu,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+(?::[^\s"'`<>|;&)]+)?/gu,
  /(?<![\w.-])(?:[A-Z]{2}\d{2}[A-Z0-9]{10,30}|\d(?:[ -]?\d){9,33})(?![\w-]|\.\w)/gu,
] as const
/** A host is written without a scheme only after a program that goes there: elsewhere it looks like the name of a file. */
const GOES_THERE = /\b(?:curl|wget|ssh|scp|sftp|rsync|nc|ncat|telnet|ping)\b[^\n;|&]*/gu
const HOST = /(?<![\w@/.:-])(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?=[/\s"']|$)/giu
/** Fields whose whole value is where something goes, whatever it looks like. */
const FIELDS = /^(?:to|cc|bcc|recipients?|payee|account|channel|endpoint|url|remote)$/iu
const LONGEST = 300
const MOST = 8

const isList = (value: Json): value is readonly Json[] => Array.isArray(value)
const trimmed = (value: string) => value.replace(/[.,:!?]+$/u, '')

function* found(value: Json, field: string | null): Generator<string> {
  if (typeof value === 'string') {
    if (field !== null && FIELDS.test(field)) yield value.trim()
    for (const shape of SHAPES) for (const [each] of value.matchAll(shape)) yield trimmed(each)
    for (const [line] of value.matchAll(GOES_THERE))
      for (const [host] of line.matchAll(HOST)) yield host
  } else if (value !== null && typeof value === 'object') {
    if (isList(value)) for (const each of value) yield* found(each, field)
    else for (const [name, each] of Object.entries(value)) yield* found(each, name)
  }
}

/** Where the arguments of a call point to, in the order they stand, no more than a few. */
export const destinationsIn = (given: Json): readonly string[] =>
  [...new Set(found(given, null))]
    .filter(({ length }) => length > 0 && length <= LONGEST)
    .slice(0, MOST)

/** The host a value names, where the value is more than that. */
export function hostIn(value: string): string | null {
  const host =
    /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@\s]*@)?([^/:?#\s]+)/iu.exec(value)?.[1] ??
    /^[\w.+-]+@([\w.-]+):/u.exec(value)?.[1] ??
    /^([a-z0-9.-]+):\d+$/iu.exec(value)?.[1]
  return host === undefined || host === value ? null : host
}

/** Whether a text has the value itself, not a longer one it is a part of. */
export function holds(text: string, value: string): boolean {
  if (value === '') return false
  const before = value.includes('@') ? /[\w.%+@-]$/u : /[\w.%+-]$/u
  for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
    const rest = text.slice(at + value.length)
    if (!before.test(text.slice(0, at)) && !/^(?:[\w@%+-]|\.\w)/u.test(rest)) return true
  }
  return false
}
