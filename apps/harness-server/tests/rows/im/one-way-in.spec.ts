import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))

it('only the IM of this release writes that an answer came from outside (HS-93)', () => {
  const writes = [
    'grep',
    '-lE',
    "from: \\{ kind: 'outside'",
    '--',
    'apps',
    'packages',
    ':!*/tests/*',
  ]
  const found = execFileSync('git', writes, { cwd: ROOT, encoding: 'utf8' })
  expect(found.trim().split('\n')).toEqual([
    'apps/harness-server/src/official-plugins/im-cards.ts',
    // A decision read back from its row.
    'packages/human-intervention/human-intervention-local/src/relational-values.ts',
  ])
})
