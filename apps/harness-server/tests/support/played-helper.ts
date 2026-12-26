import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROTOCOL } from '@omne-harness/computer-host-local'

/** One application of a pretended desktop: what it says of itself, and its one window. */
export type PlayedApp = Readonly<{
  facts: Readonly<{ key: string; name: string }> & Readonly<Record<string, unknown>>
  run: string | null
  site?: string
  elements?: readonly object[]
  /** What this application makes of a click on one of its elements: the elements it has then, by the element. */
  clicked?: Readonly<Record<string, readonly object[]>>
}>

/** What every byte of the pictures it shows says, to be looked for where none of them may be. */
export const PLAYED_PICTURE = 'a picture for a person alone'
const WHOLE_BYTES = 300_000

/** Speaks for the native helper: answers from a file the test rewrites, and writes down what it was asked. */
const SPEAKER = `
const { connect } = require('node:net')
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs')
const [desktop, log, ...args] = process.argv.slice(2)
const given = name => args[args.indexOf('--' + name) + 1]
const socket = connect(given('socket'))
const say = line => socket.write(JSON.stringify(line) + '\\n')
socket.on('close', () => process.exit(0))
socket.on('error', () => process.exit(0))
const film = connect(given('socket'))
film.on('error', () => process.exit(0))
film.write(JSON.stringify({ event: 'pictures', protocol: ${String(PROTOCOL)}, token: given('token') }) + '\\n')
say({ event: 'ready', protocol: ${String(PROTOCOL)}, token: given('token') })
// A picture every 16 ms while a window is watched, three on their way at most; the first one stands on its own.
const watched = new Map()
setInterval(() => {
  for (const [window, live] of watched) {
    if (live.made - live.seen >= 3) continue
    const alone = live.whole
    live.whole = false
    live.made += 1
    const size = alone ? ${String(WHOLE_BYTES)} : 4096
    const bytes = Buffer.alloc(size, ${JSON.stringify(PLAYED_PICTURE)} + ' ' + live.made + ' ' + Date.now() + ';')
    const codec = alone ? 'avc1.42e01f' : null
    film.write(JSON.stringify({ event: 'picture', window, number: live.made, codec, width: 800, height: 600, past: null, bytes: size }) + '\\n')
    film.write(bytes)
  }
}, 16)
const marks = new Set()
setInterval(() => {
  const { lifts } = JSON.parse(readFileSync(desktop, 'utf8') || '{}')
  if (lifts && marks.size > 0) say({ event: 'lift', locks: [...marks] })
}, 200)
const answers = {
  shows: () => null,
  watch: ({ window }) => {
    const live = watched.get(window) ?? { made: 0, seen: 0 }
    watched.set(window, Object.assign(live, { whole: true, seen: live.made }))
    return null
  },
  unwatch: ({ window }) => void watched.delete(window) ?? null,
  seen: ({ window, number }) => void (watched.has(window) && (watched.get(window).seen = number)) ?? null,
  mark: ({ lock }) => void marks.add(lock) ?? null,
  unbox: () => null,
  clear: ({ lock }) => void marks.delete(lock) ?? null,
  readiness: () => ({ kind: 'ready', missing: [] }),
  apps: (_, apps) => apps.map(({ facts, run }) => ({ app: facts, run })),
  windows: ({ run }, apps) => {
    const app = apps.find(each => each.run === run)
    return app ? [{ id: app.facts.key, title: app.facts.name, width: 800, height: 600, onScreen: true, number: app.facts.key }] : 'gone'
  },
  site: ({ window }, apps) => apps.find(each => each.facts.key === window)?.site ?? null,
  ping: () => null,
  whereabouts: () => null,
  screens: (_, __, { width, height }) => [
    { id: 'played', name: 'Played', primary: true, pixels: { width, height }, scale: 1, origin: { x: 0, y: 0 } },
  ],
  shown: (_, apps) =>
    apps
      .filter(({ run }) => run !== null)
      .map(({ facts, run }) => ({
        of: 'app', app: facts, run, window: facts.key, layer: 0, opacity: 1, shared: true,
        bounds: { x: 0, y: 0, width: 10, height: 10 },
      })),
  look: ({ window }, apps) => {
    const app = apps.find(each => each.facts.key === window)
    return app ? { kind: 'seen', elements: app.elements ?? [], complete: true, building: false } : 'gone'
  },
  halt: () => null,
  stage: () => 'in-place',
  use: () => null,
  leaves: () => null,
  act: ({ window, step }, apps, picture) => {
    const app = apps.find(each => each.facts.key === window)
    if (!app) return { kind: 'refused', why: 'gone' }
    if (marks.size > 0) return { kind: 'refused', why: 'locked' }
    // The person stops it while this is written.
    if (step.text === 'STOPPED HERE') {
      marks.add('all-1')
      say({ event: 'pressed', lock: 'all-1' })
    }
    if (step.do === 'click') app.elements = app.clicked?.[step.at.element] ?? app.elements
    if (step.do === 'type')
      app.elements = app.elements.map(one => (one.id === step.at.element ? { ...one, value: step.text } : one))
    writeFileSync(desktop, JSON.stringify({ apps, picture }))
    return { kind: 'sent', kept: step.do === 'type' && step.finish !== 'stay' }
  },
}
let heard = ''
// Under way until it is halted.
const held = []
socket.on('data', chunk => {
  heard += chunk
  const lines = heard.split('\\n')
  heard = lines.pop()
  for (const line of lines) {
    const ask = JSON.parse(line)
    const { apps, picture } = JSON.parse(readFileSync(desktop, 'utf8'))
    if (ask.do === 'halt') for (const answer of held.splice(0)) answer()
    appendFileSync(log, [ask.do, ask.window, ask.step?.do, ...(Array.isArray(ask.windows) ? ask.windows : [])].filter(Boolean).join(' ') + '\\n')
    if (ask.do === 'picture' || ask.do === 'frame') {
      const bytes = Buffer.from(picture.base64, 'base64')
      say({ ask: ask.ask, answer: { width: picture.width, height: picture.height, part: { x: 0, y: 0, width: picture.width, height: picture.height }, window: [800, 600] }, bytes: bytes.length })
      socket.write(bytes)
    } else if (!(ask.do in answers)) say({ ask: ask.ask, failed: 'unknown-command' })
    else if (ask.step?.text === 'HELD') held.push(() => say({ ask: ask.ask, answer: answers.act(ask, apps, picture) }))
    else say({ ask: ask.ask, answer: answers[ask.do](ask, apps, picture) })
  }
})
`

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>test.played-helper</string>
<key>CFBundleName</key><string>Played Helper</string>
<key>CFBundleExecutable</key><string>played</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
<key>LSArchitecturePriority</key><array><string>arm64</string><string>x86_64</string></array>
</dict></plist>
`

/** An app the system can start in place of the helper, over a desktop that is a file. It sees no real screen. */
export function playedHelper(
  picture: Readonly<{ png: Uint8Array; width: number; height: number }>,
) {
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'played-helper-')))
  const [app, desktop, log] = [
    join(place, 'Played.app'),
    join(place, 'desktop.json'),
    join(place, 'log'),
  ]
  const programs = join(app, 'Contents', 'MacOS')
  mkdirSync(programs, { recursive: true })
  writeFileSync(join(app, 'Contents', 'Info.plist'), PLIST)
  writeFileSync(join(place, 'speak.cjs'), SPEAKER)
  const words = [process.execPath, join(place, 'speak.cjs'), desktop, log]
  writeFileSync(
    join(programs, 'played'),
    `#!/bin/sh\nexec ${words.map(word => `'${word}'`).join(' ')} "$@"\n`,
  )
  chmodSync(join(programs, 'played'), 0o755)
  const { png, width, height } = picture
  const shown = { base64: Buffer.from(png).toString('base64'), width, height }
  const show = (apps: readonly PlayedApp[], more: object = {}) =>
    writeFileSync(desktop, JSON.stringify({ apps, picture: shown, ...more }))
  show([])
  return {
    app,
    stopped: join(place, 'stopped.json'),
    show,
    asked: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
  }
}
