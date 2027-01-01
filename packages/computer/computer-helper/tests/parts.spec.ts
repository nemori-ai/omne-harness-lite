/** @module-tag slow */
// Slow: compiles the helper without its own start, with a program that asks a part of it. It touches no screen.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { compile, SYSTEM } from '../scripts/compile.ts'

const NATIVE = join(import.meta.dirname, '../native')

const DARWIN = { skip: process.platform !== 'darwin', timeout: 60_000 }

/** What a program of these tests says of the native parts it is compiled with. */
function said(program: string): string {
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'computer-helper-')))
  try {
    const native = readdirSync(NATIVE)
      .filter(name => name.endsWith('.swift') && name !== 'main.swift')
      .map(name => join(NATIVE, name))
    const made = join(place, 'asked')
    const sources = [...native, join(import.meta.dirname, program)]
    execFileSync(
      'xcrun',
      ['swiftc', '-import-objc-header', join(NATIVE, 'display.h'), ...sources, '-o', made],
      { stdio: 'pipe' },
    )
    return execFileSync(made, { encoding: 'utf8', timeout: 20_000 }).trim()
  } finally {
    rmSync(place, { recursive: true, force: true })
  }
}

it(
  'nobody can use the desktop from a session that has not the screen, nor while it is locked',
  DARWIN,
  () => {
    expect(said('absence.swift').split(' ')).toEqual([
      ...Array<string>(4).fill('another-user'),
      'here',
      'here',
      'locked',
    ])
  },
)

it(
  'a window that hides more of any other is seen, one that stays in front is told of, and each has hands of its own',
  DARWIN,
  () => {
    expect(said('order.swift').split('\n')).toEqual([
      'over the front: true',
      'over one beside: true',
      'behind both: false',
      'where nothing is: false',
      'over what the front hides: false',
      'moved over: true',
      'moved up beside: false',
      'stays as it lay: false',
      'grows over it: true',
      'in front for a moment: false',
      'for a moment, and their keys go to it: true',
      'stays in front: true',
      'stays while nobody could look: true',
      'comes again and again: true',
      'comes now and then: false',
      'hands apart: true',
      'wheel holds nothing: true',
    ])
  },
)

it(
  'windows lie side by side on the screen of the agents, then where they hide least, however many there were before',
  DARWIN,
  () => {
    expect(said('slots.swift').split('\n')).toEqual([
      '1020 40 800 600',
      '2280 40 800 600',
      '1020 800 800 600',
      '2280 800 800 600',
      '1380 400 800 600',
      'larger than the screen: 1020 40 2520 1520',
      'after a thousand: inside true, hidden 0',
    ])
  },
)

it(
  'an application is called what the system calls it, and nothing but its own files is asked',
  DARWIN,
  () => {
    expect(said('names.swift').split('\n')).toEqual([
      'as the system has them: true',
      'in the words of its own: Planner',
      'renamed by the person: Mine',
      'without words: Bare',
      'with an empty one: Empty',
      'that says nothing: Mute',
    ])
  },
)

it('takes no other program for the one by which the system opens and saves', DARWIN, () => {
  const told = [
    'one of that name runs: true',
    'one of that name: false',
    'this one: false',
    'nobody: false',
    'for this one: [0, 0]',
  ]
  expect(said('panels.swift').split('\n')).toEqual(told)
})

it('it goes in time also where what it has to see to first is never over', DARWIN, () => {
  expect(said('leaving.swift')).toBe('begins')
})

it(
  'a letter is on the key where the layout has it, and what the layout has not is on none',
  DARWIN,
  () => {
    expect(JSON.parse(said('signs.swift'))).toEqual({
      // On a French keyboard the key of an American q writes a; a command of a with that place would end the application.
      'com.apple.keylayout.US': { a: 0, q: 12, '1': 18, '[': 33, é: null },
      'com.apple.keylayout.French': { a: 12, q: 0, '1': 18, '[': null, é: 19 },
      // This one is Dvorak, and American while a command is held.
      'com.apple.keylayout.DVORAK-QWERTYCMD': { a: 0, q: 12, '1': 18, '[': 33, é: null },
    })
  },
)

it(
  'what is compiled runs on the first system it says it does, not on this one alone',
  DARWIN,
  () => {
    const place = realpathSync(mkdtempSync(join(tmpdir(), 'computer-helper-')))
    try {
      const [source, made] = [join(place, 'main.swift'), join(place, 'made')]
      writeFileSync(source, 'print(1)')
      compile([source], made)
      const told = execFileSync('otool', ['-l', made], { encoding: 'utf8' })
      expect(/minos ([\d.]+)/u.exec(told)?.[1]).toBe(SYSTEM)
    } finally {
      rmSync(place, { recursive: true, force: true })
    }
  },
)
