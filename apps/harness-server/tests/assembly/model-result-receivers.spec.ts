// C10: a result of a Model call has one receiver per consumer owner. Only two places register one on
// Model: the reception of agent-host (the agent's owner) and the row model-tools (the Models tool, and
// the callers that are no tool call).
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..', '..', '..', '..')
const REGISTERS_ON_MODEL =
  /(?:modelRuntime|modelRuntimeKey\])\s*\.registerResultReceiver\(\s*([A-Z_]+)/gu

function registrations(): string[] {
  const files = execFileSync('git', ['ls-files', 'packages/*/*/src/**.ts', 'apps/*/src/**.ts'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(file => file !== '' && !file.startsWith('packages/model/'))
    // A file taken away and not committed yet is still listed.
    .filter(file => existsSync(join(ROOT, file)))
  return files.flatMap(file =>
    [...readFileSync(join(ROOT, file), 'utf8').matchAll(REGISTERS_ON_MODEL)].map(
      match => `${file} ${String(match[1])}`,
    ),
  )
}

describe('who registers a receiver of Model results (C10)', () => {
  it('is the reception of agent-host and the row model-tools, each under its own owner', () => {
    expect(registrations().sort()).toEqual([
      'apps/harness-server/src/rows/model-tools/index.ts MODELS_ASKER_CONSUMER',
      'apps/harness-server/src/rows/model-tools/index.ts MODELS_CONSUMER',
      'packages/agent/agent-host-local/src/reception.ts AGENT_CONSUMER_OWNER',
    ])
  })
})
