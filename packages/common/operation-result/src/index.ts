export type Outcome<T, F> = { ok: T } | { failure: F }

export type Ack<F> = { ok: true } | { failure: F }

export function succeed<T>(value: T): Outcome<T, never> {
  return { ok: value }
}

export function ack<F = never>(): Ack<F> {
  return { ok: true }
}

export function fail<F>(failure: F): Outcome<never, F> {
  return { failure }
}

export function isSuccess<T, F>(
  result: Outcome<T, F> | Ack<F>,
): result is { ok: T } | { ok: true } {
  return typeof result === 'object' && result !== null && 'ok' in result
}

const MAX_WORDS = 200

const plain = (char: string): string =>
  char <= ' ' || char === '\u007f' || /\s/u.test(char) ? ' ' : char

/** One safe line for a failure: its kind, then each plain detail as `name=value`, never the kind alone. */
export function failureWords<F extends Readonly<{ kind: string }>>(failure: F): string {
  const details = Object.entries(failure).flatMap(([name, value]) =>
    name !== 'kind' && ['string', 'number', 'boolean'].includes(typeof value)
      ? [`${name}=${String(value)}`]
      : [],
  )
  const said =
    details.length === 0 ? failure.kind || 'failure' : `${failure.kind}: ${details.join(' ')}`
  // Controls become spaces and an address loses its scheme marker, so the line is safe to log and to show.
  const line = [...said]
    .map(plain)
    .join('')
    .replace(/ {2,}/gu, ' ')
    .trim()
    .replaceAll('://', ':/ /')
  return line.length <= MAX_WORDS ? line : `${line.slice(0, MAX_WORDS - 1)}…`
}
