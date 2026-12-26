import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { RELEASED_ARTIFACT, SERVER_ARTIFACT } from '../tools/package.ts'

const PACK = fileURLToPath(new URL('../tools/package.ts', import.meta.url))
let base = ''
beforeEach(() => void (base = realpathSync(mkdtempSync(join(tmpdir(), 'omne-package-')))))
afterEach(() => rmSync(base, { recursive: true, force: true }))

const stepsOf = ({ alongside }: typeof SERVER_ARTIFACT) =>
  (alongside ?? []).flatMap(({ build }) => build.map(step => step.join(' ')))

it('the server that is released has its stock walked through after it is made; one made for this machine has not', () => {
  const [made, page, walked] = stepsOf(RELEASED_ARTIFACT)
  expect([made, walked]).toEqual([
    '--filter @omne-harness/harness-server run stock',
    '--filter @omne-harness/desktop run test:stock',
  ])
  expect(page).toContain('turbo run build --filter=@omne-harness/desktop')
  expect(stepsOf(SERVER_ARTIFACT).join()).not.toContain('test:stock')
})

it('without a Chrome nothing is packed, and it is said what is missing and how to go without', () => {
  const { status, stderr } = spawnSync(process.execPath, [PACK, join(base, 'server.tar.gz')], {
    encoding: 'utf8',
    env: { ...process.env, OMNE_WALK_CHROME: join(base, 'none') },
  })
  expect(status).toBe(1)
  expect(stderr).toContain('no Chrome here')
  expect(stderr).toContain('OMNE_WALK_CHROME')
  expect(stderr).toContain('--unchecked-stock')
  expect(readdirSync(base)).toEqual([])
})

it.each([[[]], [['relative.tar.gz']], [['--unchecked-stock']], [['/a.tar.gz', '/b.tar.gz']]])(
  'says how it is used when asked %j',
  args => {
    const { status, stderr } = spawnSync(process.execPath, [PACK, ...args], { encoding: 'utf8' })
    expect([status, stderr.split('\n')[0]]).toEqual([
      2,
      'usage: package-server.sh [--unchecked-stock] /absolute/new/omne-server.tar.gz',
    ])
  },
)
