const NAME = /^[\w$]{1,60}$/u
const FRAME =
  /^\s+at (?:(?:async |new )?([\w$.]{1,60}) .*\()?(?:.*[/\\(])?([\w.-]{1,60}:\d+):\d+\)?$/u

/** Names what was thrown by its class and the place it came from. Its message may hold what a person wrote, and is left out. */
export function thrownWords(thrown: unknown): string {
  if (!(thrown instanceof Error)) return `a thrown ${typeof thrown}`
  const { name, message, stack } = thrown
  const said = NAME.test(name) ? name : 'Error'
  const head = `${name}: ${message}\n`
  // The message can look like a frame, so only what follows it is read.
  if (typeof stack !== 'string' || !stack.startsWith(head)) return said
  const [, within, place] = FRAME.exec(stack.slice(head.length).split('\n', 1)[0] ?? '') ?? []
  if (place === undefined) return said
  return `${said} at ${within === undefined ? '' : `${within} `}${place}`
}
