import type { SessionId } from '@omne-harness/session-contract'
import type { OwnedRef, TelemetryPort } from '@omne-harness/telemetry-contract'
import { tenantCodec, workspaceCodec } from '@omne-harness/legal-identity'
import {
  instanceId,
  landingId,
  relativePath,
  type CopyTold,
  type LandingEnd,
  type LandingFigures,
} from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { workspaceCopyBlock } from '../../../src/rows/workspace-copies/block.ts'
import { tellLandingEnded } from '../../../src/rows/workspace-copies/telemetry.ts'
import { fixtureTenant } from '../../entry/support.ts'

const tenant = fixtureTenant('a')
const text = tenantCodec.encode(tenant)
if (!text.ok) throw new Error('no tenant')
const id = (letter: string) => instanceId(`wsi_${letter.repeat(26)}`)!
const [COPY, SOURCE, PLAIN] = [id('c'), id('a'), id('b')]
const workspace = workspaceCodec.parse('wsp_0000000000000000000000000a')
if (!workspace.ok) throw new Error('no workspace')
const TOLD: CopyTold = {
  copy: COPY,
  workspace: workspace.value,
  source: SOURCE,
  name: 'fee',
  directory: '/copies/fee',
  notHere: { count: 0, first: [] },
  prepare: null,
  check: null,
}
const at = { principal: 'agent', tenant, session: 'ses_1' as SessionId } as never

function blockOf(
  attached: readonly string[] | null,
  answers: Readonly<Record<string, CopyTold | null | 'unavailable'>>,
) {
  let asked = 0
  const block = workspaceCopyBlock({
    copies: () => ({ tell: async (_, instance) => ((asked += 1), answers[instance] ?? null) }),
    attached: async () => attached,
  })
  return {
    read: async () => block.read(at, new AbortController().signal as never),
    asked: () => asked,
  }
}

it('tells a session of each copy it works in, asks for each once, and tells nothing to one that works in none', async () => {
  const told = { ...TOLD, notHere: { count: 1, first: [relativePath('.env')!] }, prepare: 'make' }
  const { read, asked } = blockOf([COPY, PLAIN, COPY], { [COPY]: told })
  const first = JSON.stringify(await read())
  expect(first).toContain('/copies/fee')
  expect(first).toContain('.env')
  expect(first).toContain('make')
  expect(JSON.stringify(await read())).toBe(first)
  expect(asked()).toBe(2)
  const none = JSON.stringify(await blockOf([PLAIN], {}).read())
  expect(none).not.toContain('You work in a copy')
})

it('does not say there is no copy while that cannot be told', async () => {
  expect(await blockOf(null, {}).read()).toBeUndefined()
  expect(await blockOf([COPY], { [COPY]: 'unavailable' }).read()).toBeUndefined()
})

const INSTANCE: OwnedRef = { owner: 'harness-server', ref: 'workspace-copies' }
const FIGURES: LandingFigures = {
  tenant: text.value,
  timesSentBack: 1,
  sentBackFor: { 'check-failed': 1 },
  written: {
    files: 3,
    rounds: 1,
    checked: 'no-check',
    queuedMs: 4,
    takingInMs: 6,
    checkingMs: 8,
    untilRecordedMs: 20,
    writingMs: 5,
  },
}

function toldOf(end: LandingEnd, figures: LandingFigures) {
  const events: object[] = []
  const port = {
    bind: () => ({ event: (_: unknown, fields: object) => events.push(fields) }),
    discard: () => events.push({}),
  } as unknown as TelemetryPort
  tellLandingEnded(port, INSTANCE, end, figures)
  return events
}

it('one event for a landing that ended, with numbers and kinds alone', () => {
  const landed: LandingEnd = { kind: 'landed', landing: landingId('l1')! }
  expect(toldOf(landed, FIGURES)).toEqual([
    { end: 'landed', why: 'none', timesSentBack: 1, sentBackCheckFailed: 1, ...FIGURES.written },
  ])
  const files = [{ path: relativePath('secret/name.ts')!, why: 'read-only' as const }]
  const stop = { kind: 'cannot-write' as const, files, count: 1 }
  const [event] = toldOf({ kind: 'stopped', stop, landing: null }, { ...FIGURES, written: null })
  expect(event).toEqual({
    end: 'stopped',
    why: 'cannot-write',
    timesSentBack: 1,
    sentBackCheckFailed: 1,
  })
})
