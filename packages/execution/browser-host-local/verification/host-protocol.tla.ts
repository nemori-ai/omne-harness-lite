import { HOST_LIMITS, readHostMessage, readPageEvent } from '../src/host-protocol.ts'

const fill = (char: string, count: number): string => {
  let out = ''
  for (let at = 0; at < count; at += 1) out += char
  return out
}

let bad = false
let steps = 0

export const doOpened = (over: 0 | 1) => {
  if (steps >= 6) return
  steps += 1
  const target = over === 1 ? fill('t', HOST_LIMITS.target + 1) : 't1'
  const read = readHostMessage({ ask: 1, reply: { to: 'open', target } })
  if (read === undefined || !('ask' in read) || read.ask !== 1) bad = true
  else if ((over === 1) !== 'refused' in read) bad = true
}

export const doExport = (over: 0 | 1) => {
  if (steps >= 6) return
  steps += 1
  const cookie = {
    name: 'sid',
    value: over === 1 ? fill('v', HOST_LIMITS.cookieText + 1) : 'v',
    domain: 'a.test',
    hostOnly: true,
    path: '/',
    secure: false,
    httpOnly: true,
    sameSite: 'lax',
    expires: null,
  }
  const read = readHostMessage({ ask: 2, reply: { to: 'export', cookies: [cookie] } })
  if (read === undefined || !('ask' in read) || read.ask !== 2) bad = true
  else if ((over === 1) !== 'refused' in read) bad = true
}

export const doPageEvent = (kind: 0 | 1 | 2, over: 0 | 1) => {
  if (steps >= 6) return
  steps += 1
  const value =
    kind === 0
      ? { kind: 'navigated', url: over === 1 ? fill('u', HOST_LIMITS.url + 1) : 'https://a.test' }
      : kind === 1
        ? {
            kind: 'dialog-closed',
            message: over === 1 ? fill('m', HOST_LIMITS.message + 1) : 'sure?',
          }
        : { kind: 'copy-refused' }
  const happened = readPageEvent(value)
  if (over === 1 && kind !== 2) {
    if (happened !== undefined) bad = true
  } else if (happened === undefined) bad = true
}

export const doMessage = (variant: 0 | 1 | 2) => {
  if (steps >= 6) return
  steps += 1
  const message =
    variant === 0
      ? { ask: 1, reply: { to: 'open', target: 't1' } }
      : variant === 1
        ? { event: 'ready', protocol: 2 }
        : { event: 'page', target: 't1', happened: { kind: 'copy-refused' } }
  const read = readHostMessage(message)
  if (read === undefined) bad = true
  else if (JSON.stringify(read) !== JSON.stringify(message)) bad = true
}

export const invHostProtocolBoundsRoundTripAndRefusals = () => !bad
