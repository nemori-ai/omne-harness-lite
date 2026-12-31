import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clientOf, fateOf, runEnded } from '../src/driver/client.ts'
import { tellsTrouble } from '../src/driver/lab.ts'
import { describe, expect, it, onTestFinished } from 'vitest'

const printed = (fate: unknown): string => JSON.stringify({ messageId: 'm', body: { fate } })

describe('the fate of the input a round began with', () => {
  it('reads the fate the command line prints', () => {
    expect(fateOf(printed({ kind: 'taken', run: 'run-1' }))).toEqual({
      kind: 'taken',
      run: 'run-1',
    })
  })

  it('refuses a print that carries no fate, and shows it', () => {
    for (const text of [
      '{}',
      '{"body":{}}',
      '{"body":{"fate":{}}}',
      '{"body":{"fate":{"kind":3}}}',
    ])
      expect(() => fateOf(text)).toThrow(`no fate was read: ${text}`)
  })

  it('takes the round as ended once the input is answered by a run that is no longer active', () => {
    for (const terminal of ['completed', 'failed', 'cancelled'])
      expect(runEnded({ kind: 'answered', terminal })).toBe(true)
  })

  it('goes on waiting while the input is pending, taken, or answered by a run still active', () => {
    expect(runEnded({ kind: 'pending' })).toBe(false)
    expect(runEnded({ kind: 'taken' })).toBe(false)
    expect(runEnded({ kind: 'answered', terminal: 'active' })).toBe(false)
  })

  it('gives up with the reason when the input will never be answered', () => {
    expect(() => runEnded({ kind: 'settled', by: 'archived' })).toThrow(
      'the input was settled by archived',
    )
    expect(() => runEnded({ kind: 'settled' })).toThrow('the input was settled by ?')
    expect(() => runEnded({ kind: 'refused', reason: 'too long' })).toThrow(
      'the input was refused: too long',
    )
    expect(() => runEnded({ kind: 'refused' })).toThrow('the input was refused: ?')
  })
})

/** A checkout whose command line answers every command with this. */
function commandLine(answer: string): Readonly<{ root: string; directory: string }> {
  const root = mkdtempSync(join(tmpdir(), 'bench-client-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'apps/cli/dist'), { recursive: true })
  writeFileSync(join(root, 'apps/cli/dist/bin.js'), answer)
  return { root, directory: root }
}

describe('a command that does not end as it should', () => {
  const unavailable = "console.error('basis-unavailable'); process.exitCode = 4"

  it('is told with what the server had said by then', async () => {
    let said = ''
    const lab = { server: 'http://127.0.0.1:1', told: () => said }
    const client = clientOf({ ...commandLine(unavailable), lab })
    said = '{"kind":"telemetry","level":"warn","owner":"storage"}'
    await expect(client.history('s1')).rejects.toThrow(
      `omne read-history ended with 4: basis-unavailable\nThe server by then: ${said}`,
    )
  })

  it('says so when the server had said nothing', async () => {
    const lab = { server: 'http://127.0.0.1:1', told: () => '' }
    await expect(clientOf({ ...commandLine(unavailable), lab }).history('s1')).rejects.toThrow(
      'The server by then: said of nothing that it went wrong',
    )
  })

  it('keeps of the telemetry only what says that something went wrong, and of the rest every line', () => {
    const telemetry = (line: object) => tellsTrouble({ kind: 'telemetry', ...line })
    expect(telemetry({ signal: 'log', level: 'error' })).toBe(true)
    expect(telemetry({ signal: 'event', level: 'warn' })).toBe(true)
    expect(telemetry({ signal: 'segment-end', outcome: 'failure' })).toBe(true)
    expect(telemetry({ signal: 'segment-end', outcome: 'unknown' })).toBe(true)
    expect(telemetry({ signal: 'segment-end', outcome: 'ok' })).toBe(false)
    expect(telemetry({ signal: 'event', level: 'info' })).toBe(false)
    expect(telemetry({ signal: 'metric', value: 1 })).toBe(false)
    expect(tellsTrouble({ kind: 'row-stopped' })).toBe(true)
  })
})
