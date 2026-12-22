import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { HOST_PROTOCOL_KEY } from '../src/host-protocol.ts'
import { macosSeatProbe } from '../src/macos-seat.ts'

const made: string[] = []
afterEach(() => {
  for (const each of made.splice(0)) rmSync(each, { recursive: true, force: true })
})

function bundle(entries?: string): string {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'omne-bundle-')))
  made.push(path)
  mkdirSync(join(path, 'Contents'))
  if (entries !== undefined)
    writeFileSync(join(path, 'Contents', 'Info.plist'), `<plist><dict>${entries}</dict></plist>`)
  return path
}

const read = async (path: string) => [
  await macosSeatProbe.outOfDock(path),
  await macosSeatProbe.hostProtocol(path),
]
const ui = (value: string) => `<key>LSUIElement</key>\n<${value}/>`
const speaks = (value: string) => `<key>${HOST_PROTOCOL_KEY}</key>${value}`

it.each([
  ['both', ui('true') + speaks('<integer>14</integer>'), [true, 14]],
  ['neither', '<key>Other</key><true/>', [undefined, undefined]],
  ['a host that goes in the Dock', ui('false'), [false, undefined]],
  [
    'a value of another key after an unreadable one',
    speaks('<string>4</string>') + ui('true'),
    [true, undefined],
  ],
  ['no list at all', undefined, [undefined, undefined]],
])('reads what a bundle declares: %s', async (_name, entries, said) => {
  expect(await read(bundle(entries))).toEqual(said)
})
