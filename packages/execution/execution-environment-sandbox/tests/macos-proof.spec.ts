/** @module-tag slow */
// 自检要真起关住的进程，只在 macOS 上跑。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SandboxBackend } from '@omne-harness/execution-environment-sandbox'
import { createSeatbeltBackend } from '../src/macos-seatbelt/backend.ts'
import { foundIn } from '../src/macos-seatbelt/prove.ts'
import * as rules from '../src/macos-seatbelt/rules-text.ts'

const original = rules.SEATBELT_RULES
const text = vi.hoisted(() => ({ rules: '' }))
vi.mock('../src/macos-seatbelt/rules-text.ts', async actual => {
  const real = await actual<typeof rules>()
  return {
    get SEATBELT_RULES() {
      return text.rules === '' ? real.SEATBELT_RULES : text.rules
    },
  }
})

/** One rule taken out or written wrongly at a time; the check of the machine has to see each. */
const BROKEN: readonly (readonly [string, ...(readonly [string, string])[]])[] = [
  [
    'a secret is read',
    [
      '(deny file-read* file-test-existence file-write* (with message (why "secret")) (subpath p))',
      '#t',
    ],
  ],
  [
    'what is hidden is read',
    [
      '(deny file-test-existence file-read* file-write* (with errno ENOENT) (with message (why "secret")) (subpath p))',
      '#t',
    ],
  ],
  [
    'a rule of one operation hides what an exception shows',
    [
      '(deny file-test-existence file-read* file-write* (with errno ENOENT) (with message (why "secret")) (subpath p))',
      '(deny file-test-existence file-read-data file-write* (with errno ENOENT) (with message (why "secret")) (subpath p))',
    ],
  ],
  [
    'the way to an exception is shut',
    ['(allow file-read-metadata file-test-existence (literal p))', '#t'],
  ],
  [
    'a directory above says it is not there',
    ['(deny file-read-data (with message (why "secret")) (literal p))', '#t'],
  ],
  ['other processes are looked at', ['(deny process-info* (with message (why "process")))', '']],
  [
    'ports in use are reached',
    ['(deny network-outbound (with message (why "port")) (remote ip (local-port n)))', '#t'],
  ],
  ['the network is open', ['(deny network* (with message (why "network")))', '(allow network*)']],
  [
    'the trust service is asked',
    [
      '(global-name "com.apple.system.opendirectoryd.libinfo")',
      '(global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.trustd.agent")',
    ],
  ],
  [
    'a file with two names is written',
    [
      '(vnode-type REGULAR-FILE) (file-attribute has-multiple-names)',
      '(vnode-type REGULAR-FILE) (literal "/nowhere")',
    ],
  ],
  ['what is kept is written', ['(deny file-write* (with message (why "keep")) (subpath p))', '#t']],
  [
    'a file only read is changed',
    ['(deny system-fcntl (with message (why "other")) (fcntl-command 80 110))', ''],
  ],
  [
    'the shared temporary directory is there',
    [
      '(deny file-test-existence (with errno ENOENT) (with no-report) (literal (param "USERTEMP")))',
      '',
    ],
  ],
  [
    'everything is written',
    ['(deny file-write* (with message (why "outside")))', '(allow file-write*)'],
  ],
  [
    'the rules name no such operation',
    ['(allow process-exec* process-fork)', '(allow process-exe* process-fork)'],
  ],
  ['the rules end half way', ['(deny signal job-creation', '(quit) (deny signal job-creation']],
]

describe(
  'the check before a sandbox is offered (INV-EE22)',
  { skip: process.platform !== 'darwin' },
  () => {
    let backend: SandboxBackend
    beforeAll(async () => {
      text.rules = ''
      backend = await createSeatbeltBackend({ doors: 4 })
    })
    afterAll(() => backend.close())

    it('holds on this machine', async () => {
      expect(await backend.prove()).toEqual({ kind: 'holds' })
    })

    it('removes what a check left whose process is gone, and nothing it cannot tell that of', async () => {
      const over = spawnSync('/usr/bin/true')
      const dirs = [String(over.pid), String(process.pid)].map(pid =>
        mkdtempSync(`/private/tmp/omne-check-${pid}-`),
      )
      const unnamed = mkdtempSync('/private/tmp/omne-check-')
      try {
        await backend.prove()
        expect([...dirs, unnamed].map(dir => existsSync(dir))).toEqual([false, true, true])
      } finally {
        for (const dir of [...dirs, unnamed]) rmSync(dir, { recursive: true, force: true })
      }
    })

    it('called off, rejects and leaves no directory of its own, whenever that comes', async () => {
      const own = () =>
        readdirSync('/private/tmp').filter(name =>
          name.startsWith(`omne-check-${String(process.pid)}-`),
        )
      const before = new AbortController()
      before.abort(new Error('called off'))
      await expect(backend.prove(before.signal)).rejects.toThrow('called off')
      const during = new AbortController()
      const proving = backend.prove(during.signal)
      proving.catch(() => undefined)
      await vi.waitUntil(() => own().length > 0, { timeout: 30_000, interval: 1 })
      during.abort(new Error('called off'))
      await expect(proving).rejects.toThrow('called off')
      expect(own()).toEqual([])
    })

    it.each(BROKEN)('does not hold when %s', async (_, ...changes) => {
      let broken = original
      for (const [from, to] of changes) {
        expect(broken).toContain(from!)
        broken = broken.replace(from!, () => to!)
      }
      text.rules = broken
      const own = await createSeatbeltBackend({ doors: 4 })
      try {
        const proof = await own.prove()
        expect(proof.kind).toBe('does-not-hold')
        expect(proof).not.toMatchObject({ found: expect.stringContaining('missing') })
      } finally {
        text.rules = ''
        await own.close()
      }
    })
  },
)

it('names what was let through and what was not, and takes no short answer', () => {
  expect(foundIn('reads a secret\tcannot\tcan\nstarts a child\tcan\tcannot\n')).toBe(
    'it reads a secret; it never starts a child',
  )
  expect(foundIn('reads a secret\tcannot\tcannot\n')).toBe('the check did not come to its end')
  expect(foundIn('')).not.toBeNull()
})
