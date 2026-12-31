import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { licencesOf } from '../src/third-party.ts'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kit-licences-')))
afterAll(() => rmSync(root, { recursive: true }))

const holds = (name: string, files: Readonly<Record<string, string>>) => {
  const home = join(root, 'node_modules', name)
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'package.json'), JSON.stringify({ name, version: '1.0.0' }))
  for (const [file, text] of Object.entries(files)) writeFileSync(join(home, file), text)
}
const built = (inputs: Readonly<Record<string, number>>) =>
  ({
    inputs: {},
    outputs: {
      'kit.mjs': {
        inputs: Object.fromEntries(
          Object.entries(inputs).map(([path, bytesInOutput]) => [path, { bytesInOutput }]),
        ),
      },
    },
  }) as never

it('each package of others in the build is told once, with every licence text it came with', () => {
  holds('b', { 'LICENSE.md': 'text of b\n' })
  holds('@a/c', { LICENCE: 'text of c', NOTICE: 'notice of c' })
  holds('unused', {})
  const told = licencesOf(
    built({
      'src/bin.ts': 9,
      'node_modules/b/x.js': 1,
      'node_modules/b/y.js': 1,
      'node_modules/@a/c/z.js': 1,
      'node_modules/unused/u.js': 0,
    }),
    root,
  )
  expect(told).toBe(
    `@a/c 1.0.0\n\ntext of c\n\nnotice of c\n\n${'-'.repeat(72)}\n\nb 1.0.0\n\ntext of b\n`,
  )
})

it('a package that came with no licence text is not given on', () => {
  holds('bare', {})
  expect(() => licencesOf(built({ 'node_modules/bare/x.js': 1 }), root)).toThrow(
    'bare 1.0.0 came with no licence text',
  )
})
