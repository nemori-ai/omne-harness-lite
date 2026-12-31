/** @module-tag slow */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

it(
  'serves a program that knows no Cordis, no session and no permission, and answers for itself',
  { skip: process.platform !== 'darwin' },
  () => {
    const program = fileURLToPath(new URL('alone/program.mjs', import.meta.url))
    const port = 48_600 + (process.pid % 200) * 2
    const told: unknown = JSON.parse(
      execFileSync(process.execPath, [program, String(port)], { encoding: 'utf8' }),
    )
    expect(told).toMatchObject({
      proof: { kind: 'holds' },
      said: expect.stringMatching(/^in\n[^]*Operation not permitted[^]*a\.example is not for you/u),
      refused: [{ to: 'a.example:80', times: 1, why: 'a.example is not for you' }],
      lines: ['refused'],
    })
  },
)
