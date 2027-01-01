import { describe, expect, it } from 'vitest'
import type { SourceFile } from '@omne-harness/repo-toolchain'
import { OUTBOUND_SITES, outboundEffectsRegistered } from '../src/rules/index.ts'

const file = (path: string, text: string): SourceFile => ({ path, text })
const found = (files: readonly SourceFile[]): string[] =>
  outboundEffectsRegistered.check([...files]).map(v => `${v.path}:${String(v.line)}`)

describe('outbound-effects-registered', () => {
  it('reports a server source file that reaches outside the process and is not registered', () => {
    const cases = [
      file('notes/notes-local/src/push.ts', "const x = 1\nimport { request } from 'node:https'"),
      file('notes/notes-local/src/run.ts', "import { spawn } from 'node:child_process'"),
      file(
        'notes/notes-local/src/get.ts',
        'export const get = async () => {\n  await fetch(url)\n}',
      ),
      file('notes/notes-local/src/port.ts', 'const send = options.fetch ?? fetch'),
      file('notes/notes-local/src/live.ts', 'const socket = new WebSocket(url)'),
      file('harness-server/src/rows/notes/web.ts', "import { fetch as get } from 'undici'"),
      file('notes/notes-chat/src/send.ts', "import { WebClient } from '@slack/web-api'"),
      file('notes/notes-chat/src/names.ts', "import type { WebClient } from '@slack/web-api'"),
    ]
    expect(found(cases)).toEqual([
      'notes/notes-local/src/push.ts:2',
      'notes/notes-local/src/run.ts:1',
      'notes/notes-local/src/get.ts:2',
      'notes/notes-local/src/port.ts:1',
      'notes/notes-local/src/live.ts:1',
      'harness-server/src/rows/notes/web.ts:1',
      'notes/notes-chat/src/send.ts:1',
    ])
  })

  it('leaves alone type imports, methods named fetch, tests, the lab and what is outside src', () => {
    const cases = [
      file('notes/notes-local/src/a.ts', "import type { ServerResponse } from 'node:http'"),
      file('notes/notes-local/src/b.ts', 'export interface Web {\n  fetch(input: string): void\n}'),
      file('notes/notes-local/src/c.ts', 'return Object.freeze({ search, fetch })'),
      file('notes/notes-local/src/g.ts', 'function fresh(fetch: () => void, other?: 1) {}'),
      file('notes/notes-local/src/d.ts', '// await fetch(url)\nconst text = "await fetch(url)"'),
      file('notes/notes-local/tests/e.spec.ts', "import { request } from 'node:http'"),
      file('harness-server/src/lab/gateway.ts', "import { request } from 'node:http'"),
      file('harness-server/tests/f.spec.ts', "import { spawn } from 'node:child_process'"),
    ]
    expect(found(cases)).toEqual([])
  })

  it('takes a registered file and a file under a registered directory', () => {
    const cases = [
      file('model/pi-ai-transport/src/http.ts', "import { request } from 'node:https'"),
      file(
        'execution/execution-environment-host-local/src/macos-execution/commands.ts',
        "import { spawn } from 'node:child_process'",
      ),
    ]
    expect(found(cases)).toEqual([])
  })

  it('reports a registered site that no longer reaches outside the process', () => {
    const cases = [
      file('model/pi-ai-transport/src/http.ts', 'export const nothing = 1'),
      file('tool/tool-host-local/src/web/fetch.ts', 'export const nothing = 1'),
    ]
    expect(found(cases)).toEqual([
      'model/pi-ai-transport/src/http.ts:1',
      'tool/tool-host-local/src/web/:1',
    ])
  })

  it('says for every site whether a gate stands before it', () => {
    for (const [site, note] of Object.entries(OUTBOUND_SITES))
      expect([site, /^(gated|not gated|not the server|no effect)\b/.test(note)]).toEqual([
        site,
        true,
      ])
  })
})
