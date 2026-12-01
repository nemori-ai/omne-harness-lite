import { describe, expect, it } from 'vitest'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const operations = pluginProtocol.operations
const manifest = JSON.stringify({
  schema: 1,
  name: 'notes',
  summary: 'Notes',
  client: { members: [] },
})
const file = { path: 'client/index.js', digest: 'ab12', bytes: 120 }
const plugin = { name: 'notes', version: '0123456789abcdef', manifest, files: [file] }
const read = { tenant, name: 'notes', version: '0123456789abcdef', path: file.path }
const loaded = { name: 'notes', version: 'v1', state: 'loaded', reason: null }
const part = {
  name: 'notes.send',
  label: '发送按钮',
  summary: '把写好的一条发出去',
  depths: ['tokens', 'style'],
  within: 'notes.composer',
}
const reported = {
  plugins: [
    loaded,
    { name: 'board', version: 'v2', state: 'failed', reason: 'module threw' },
    { name: 'clock', version: 'v3', state: 'held', reason: null },
  ],
  points: [{ name: 'notes.card', summary: 'How a note of one kind is drawn.' }],
  parts: [part, { ...part, name: 'notes.composer', depths: [], within: null }],
}

describe('the bodies of plugin/v1 go to the wire and back unchanged', () => {
  it.each([
    ['list-wanted', { tenant, side: 'client' }],
    ['list-wanted', { tenant, side: 'server' }],
    ['read-file', { ...read, offset: 0, limit: 65536 }],
    ['report-loaded', { tenant, client: 'desktop-1', plugins: [], points: [], parts: [] }],
    ['report-loaded', { tenant, client: 'desktop-1', ...reported }],
    ['list-reports', { tenant }],
    ['describe-data', { tenant, name: 'notes' }],
    ['clear-data', { tenant, name: 'notes' }],
  ] as const)('%s %j', (name, body) => {
    expectRoundTrip(operations[name].body, body)
  })

  it.each([
    ['list-wanted', { tenant, side: 'both' }],
    ['list-wanted', { side: 'client' }],
    ['read-file', { ...read, offset: -1, limit: 10 }],
    ['read-file', { ...read, offset: 0, limit: '10' }],
    ['read-file', { ...read, limit: 10 }],
    [
      'report-loaded',
      { tenant, client: 'desktop-1', ...reported, plugins: [{ ...loaded, state: 'loading' }] },
    ],
    [
      'report-loaded',
      {
        tenant,
        client: 'desktop-1',
        ...reported,
        plugins: [{ name: 'notes', version: 'v1', state: 'loaded' }],
      },
    ],
    ['report-loaded', { tenant, ...reported }],
    ['report-loaded', { tenant, client: 'desktop-1', plugins: [] }],
    [
      'report-loaded',
      { tenant, client: 'desktop-1', ...reported, parts: [{ ...part, depths: ['layout'] }] },
    ],
    [
      'report-loaded',
      { tenant, client: 'desktop-1', ...reported, parts: [{ name: 'notes.send' }] },
    ],
    [
      'report-loaded',
      { tenant, client: 'desktop-1', ...reported, points: [{ name: 'notes.card' }] },
    ],
    ['list-reports', {}],
    ['describe-data', { tenant }],
    ['clear-data', { name: 'notes' }],
  ] as const)('%s refuses %j', (name, body) => {
    expect(readSample(operations[name].body, body).ok).toBe(false)
  })
})

describe('the outcomes of plugin/v1 go to the wire and back unchanged', () => {
  it.each([
    ['list-wanted', 'succeeded', { plugins: [] }],
    ['list-wanted', 'succeeded', { plugins: [plugin] }],
    ['read-file', 'succeeded', { part: 'aGVsbG8=', next: 5, bytes: 120 }],
    ['read-file', 'succeeded', { part: '', next: null, bytes: 0 }],
    ['read-file', 'not-found', { reason: 'plugin' }],
    ['read-file', 'not-found', { reason: 'file' }],
    ['read-file', 'limited', {}],
    ['report-loaded', 'succeeded', {}],
    ['describe-data', 'succeeded', { entries: 3, bytes: 120, updated: 1_700_000_000_000 }],
    ['describe-data', 'succeeded', { entries: 0, bytes: 0, updated: null }],
    ['clear-data', 'succeeded', { deleted: 3 }],
  ] as const)('%s %s %j', (name, outcome, body) => {
    const outcomes = operations[name].outcomes as Record<string, unknown>
    expectRoundTrip(outcomes[outcome] as never, body)
  })

  it.each([
    ['list-wanted', 'succeeded', { plugins: [{ ...plugin, manifest: { schema: 1 } }] }],
    ['list-wanted', 'succeeded', { plugins: [{ ...plugin, files: [{ ...file, bytes: '120' }] }] }],
    ['read-file', 'succeeded', { part: 'not base64!', next: null, bytes: 0 }],
    ['read-file', 'not-found', { reason: 'version' }],
    ['report-loaded', 'succeeded', { plugins: [] }],
  ] as const)('%s %s refuses %j', (name, outcome, body) => {
    const outcomes = operations[name].outcomes as Record<string, unknown>
    expect(readSample(outcomes[outcome] as never, body).ok).toBe(false)
  })

  it('a part is bytes in the process and base64 on the wire', () => {
    const body = expectRoundTrip(operations['read-file'].outcomes.succeeded, {
      part: 'aGVsbG8=',
      next: null,
      bytes: 5,
    }) as { part: Uint8Array }
    expect(new TextDecoder().decode(body.part)).toBe('hello')
  })

  it('list-reports answers what each client of the tenant reported last', () => {
    const { succeeded } = operations['list-reports'].outcomes
    expectRoundTrip(succeeded, { clients: [] })
    expectRoundTrip(succeeded, { clients: [{ client: 'desktop-1', ...reported }] })
    expect(readSample(succeeded, { clients: [{ ...reported }] }).ok).toBe(false)
  })

  it('a member this shell does not carry goes as the manifest writes it, the empty key of a point without keys too', () => {
    const body = operations['report-loaded'].body
    const notCarried = [
      { point: 'shell.pages', key: '', id: 'notes' },
      { point: 'desk.tray-title', key: '' },
      { point: 'desk.widget', key: 'pomodoro.timer' },
    ]
    const told = { tenant, client: 'widgets-1', ...reported, plugins: [{ ...loaded, notCarried }] }
    expectRoundTrip(body, told)
    expectRoundTrip(operations['list-reports'].outcomes.succeeded, {
      clients: [{ client: 'widgets-1', ...reported, plugins: [{ ...loaded, notCarried }] }],
    })
    const before = { ...told, plugins: [{ ...loaded, elsewhere: notCarried }] }
    expect(readSample(body, before).ok).toBe(false)
  })

  it('observe-wanted opens on one side of a tenant for one client, and says only that it may have changed', () => {
    const observation = pluginProtocol.observations['observe-wanted']
    expectRoundTrip(observation.open, { tenant, side: 'client', client: 'desktop-1' })
    expect(readSample(observation.open, { tenant, side: 'client' }).ok).toBe(false)
    expectRoundTrip(observation.frame, { kind: 'changed' })
    expect(readSample(observation.frame, { kind: 'changed', plugins: [] }).ok).toBe(false)
    expect(readSample(observation.open, { tenant }).ok).toBe(false)
  })
})
