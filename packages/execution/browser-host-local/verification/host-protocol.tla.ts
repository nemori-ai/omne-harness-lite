import {
  HOST_LIMITS,
  readHostMessage,
  readHostRequest,
  readPageEvent,
} from '../src/host-protocol.ts'

const CONTROL = /[\r\n\0]/u
const fill = (char: string, count: number): string => {
  let out = ''
  for (let at = 0; at < count; at += 1) out += char
  return out
}

let bad = false
let steps = 0

export const doOpen = (identity: string) => {
  if (steps >= 6) return
  steps += 1
  const request = readHostRequest({ ask: 1, command: { do: 'open', identity } })
  if (request === undefined) return
  if (request.command.do !== 'open' || request.command.identity.length > HOST_LIMITS.identity)
    bad = true
  if (
    JSON.stringify(readHostRequest(JSON.parse(JSON.stringify(request)))) !== JSON.stringify(request)
  )
    bad = true
}

export const doImport = (over: 0 | 1, emptyName: 0 | 1) => {
  if (steps >= 6) return
  steps += 1
  const cookie = {
    name: emptyName === 1 ? '' : 'sid',
    value: over === 1 ? fill('v', HOST_LIMITS.cookieText + 1) : 'v',
    domain: 'a.test',
    hostOnly: true,
    path: '/',
    secure: false,
    httpOnly: true,
    sameSite: 'lax',
    expires: null,
  }
  const request = readHostRequest({
    ask: 2,
    command: { do: 'import', identity: 'i', cookies: [cookie] },
  })
  if (request === undefined) return
  if (request.command.do !== 'import') bad = true
  else if (over === 1) bad = true
  else if (request.command.cookies[0]?.value.length !== cookie.value.length) bad = true
}

export const doProxy = (variant: 0 | 1 | 2 | 3 | 4) => {
  if (steps >= 6) return
  steps += 1
  const proxy =
    variant === 0
      ? { rules: 'http://gate.example:7777', bypass: null, username: null, password: null }
      : variant === 1
        ? {
            rules: 'http://gate.example:7777\nX-Inject: 1',
            bypass: null,
            username: null,
            password: null,
          }
        : variant === 2
          ? {
              rules: 'http://gate.example:7777',
              bypass: 'localhost\r\nX-Inject: 1',
              username: null,
              password: null,
            }
          : variant === 3
            ? { rules: 'http://gate.example:7777', bypass: null, username: 'u\nX', password: null }
            : { rules: 'http://gate.example:7777', bypass: null, username: null, password: 'p\0w' }
  const request = readHostRequest({ ask: 3, command: { do: 'proxy', proxy } })
  if (variant === 0) {
    if (request === undefined) bad = true
    return
  }
  if (request !== undefined) bad = true
  if (request !== undefined && variant > 0) {
    const accepted = request.command
    if (accepted.do === 'proxy' && accepted.proxy !== null) {
      if (
        CONTROL.test(accepted.proxy.rules) ||
        (accepted.proxy.bypass !== null && CONTROL.test(accepted.proxy.bypass)) ||
        (accepted.proxy.username !== null && CONTROL.test(accepted.proxy.username)) ||
        (accepted.proxy.password !== null && CONTROL.test(accepted.proxy.password))
      )
        bad = true
    }
  }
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
