// Runs in the page's own world, before its scripts: what would reach the person by itself is held back here.
import { askedBy, BUSY_EVENT, COOKIE_EVENT, HELD_EVENT } from './words.ts'

const globals = globalThis as { __omneSealing?: string }
const sealing = globals.__omneSealing ?? ''
delete globals.__omneSealing

let sealed = true
const say = (type: string, detail: unknown) =>
  document.dispatchEvent(new CustomEvent(type, { detail }))
document.addEventListener(sealing, event => {
  sealed = (event as CustomEvent<unknown>).detail !== false
})
say(askedBy(sealing), null)

type Method = (this: unknown, ...args: unknown[]) => unknown
/** Puts another behaviour in a method's place, which keeps its name and shape. */
function replace(owner: object | undefined, name: string, make: (own: Method) => Method): void {
  const own = owner === undefined ? undefined : Object.getOwnPropertyDescriptor(owner, name)
  if (owner === undefined || typeof own?.value !== 'function') return
  const value = new Proxy(own.value as Method, {
    apply: (target, self, args) => Reflect.apply(make(target), self, args as unknown[]),
  })
  Object.defineProperty(owner, name, { ...own, value })
}

const refused = (what: string) => {
  say(HELD_EVENT, what)
  return Promise.reject(new DOMException('The request is not allowed.', 'NotAllowedError'))
}
const page = globalThis as unknown as Record<string, { prototype: object } | undefined>
for (const name of ['write', 'writeText', 'read', 'readText'])
  replace(
    page.Clipboard?.prototype,
    name,
    own =>
      function (...args) {
        return sealed ? refused('copy-refused') : own.apply(this, args)
      },
  )
replace(page.Geolocation?.prototype, 'getCurrentPosition', () => (_done, failed) => {
  say(HELD_EVENT, 'geolocation')
  if (typeof failed === 'function') queueMicrotask(() => failed({ code: 1, message: 'denied' }))
})
replace(page.Geolocation?.prototype, 'watchPosition', () => (_done, failed) => {
  say(HELD_EVENT, 'geolocation')
  if (typeof failed === 'function') queueMicrotask(() => failed({ code: 1, message: 'denied' }))
  return 0
})
replace(
  page.Notification,
  'requestPermission',
  own =>
    function (...args) {
      say(HELD_EVENT, 'notifications')
      return own.apply(this, args)
    },
)
replace(page.SpeechSynthesis?.prototype, 'speak', () => () => undefined)
replace(page.HTMLVideoElement?.prototype, 'requestPictureInPicture', () => () => refused('pip'))
replace(page.HTMLVideoElement?.prototype, 'webkitSetPresentationMode', () => () => undefined)
replace(globalThis, 'print', () => () => undefined)

const cookie = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')
const write = cookie?.set
if (cookie !== undefined && write !== undefined)
  Object.defineProperty(Document.prototype, 'cookie', {
    ...cookie,
    set: new Proxy(write, {
      apply(target, self, args) {
        Reflect.apply(target, self, args)
        say(COOKIE_EVENT, null)
      },
    }),
  })

const during = <T>(work: () => Promise<T>): Promise<T> => {
  say(BUSY_EVENT, true)
  return work().finally(() => say(BUSY_EVENT, false))
}
replace(
  globalThis,
  'fetch',
  own =>
    function (...args) {
      return during(() => own.apply(this, args) as Promise<unknown>)
    },
)
replace(
  page.XMLHttpRequest?.prototype,
  'send',
  own =>
    function (...args) {
      say(BUSY_EVENT, true)
      ;(this as XMLHttpRequest).addEventListener('loadend', () => say(BUSY_EVENT, false), {
        once: true,
      })
      return own.apply(this, args)
    },
)
