// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { shellResult } from '../src/model/shell-result.ts'
import { ShellCall } from '../src/view/shell-call.tsx'

afterEach(cleanup)

const ENVELOPE = [
  'done output_mode=separate stop=not-requested',
  'completed exit={"kind":"code","code":0} duration_ms=84',
  'residue=none',
  'stdout observed_bytes=29 facility_discarded_bytes=0',
  'stderr observed_bytes=0 facility_discarded_bytes=0',
  'stdout facility_gaps=none discarded_observed_bytes=0',
  'build 01/48  ok',
  'build 02/48  ok',
  '',
].join('\n')

describe('the envelope Shell writes around a command', () => {
  it('reads how the command ended and keeps only what it wrote', () => {
    expect(shellResult(ENVELOPE)).toEqual({
      exit: 0,
      signal: null,
      durationMs: 84,
      output: 'build 01/48  ok\nbuild 02/48  ok',
    })
  })

  it('reads a signal, an end not known, and both streams in the order written', () => {
    const signalled = ENVELOPE.replace(
      '{"kind":"code","code":0}',
      '{"kind":"signal","signal":"SIGTERM"}',
    )
    expect(shellResult(signalled)).toMatchObject({ exit: null, signal: 'SIGTERM' })
    const unknown = ENVELOPE.replace(
      'completed exit={"kind":"code","code":0} duration_ms=84',
      'unknown reason=lost observed_duration_ms=9',
    )
    expect(shellResult(unknown)).toMatchObject({ exit: null, signal: null, durationMs: 9 })
    const both = `${ENVELOPE}stderr facility_gaps=none discarded_observed_bytes=0\nwarn\n\n`
    expect(shellResult(both)?.output).toBe('build 01/48  ok\nbuild 02/48  ok\nwarn')
  })

  it('reads it the same where the process is named, as for one that may still be there', () => {
    const named = ENVELOPE.replace('done ', 'done process={"id":"p1","generation":"g1"} ')
    expect(shellResult(named)).toEqual(shellResult(ENVELOPE))
  })

  it('is nothing for text that is not the envelope', () => {
    expect(shellResult('build 01/48  ok')).toBeNull()
    expect(shellResult('done output_mode=separate\nsomething else')).toBeNull()
  })
})

const subject = (state: string, result: string | null) => ({
  session: 'ses_a',
  call: 'call_1',
  name: 'Shell',
  arguments: { command: 'execute', intent: '跑一遍构建', params: { script: 'pnpm build' } },
  state,
  result,
})

describe('a finished call of Shell in the conversation', () => {
  it('opens on the command, how it ended in one line, then only the output; exit 0 says no word', () => {
    render(<ShellCall subject={subject('completed', ENVELOPE)} generic={() => '通用'} />)
    const line = screen.getByRole('button', { name: /Shell/ })
    expect(line.textContent).toBe('Shell跑一遍构建execute pnpm build')
    expect(line.querySelector('[data-state-word]')).toBeNull()
    fireEvent.click(line)
    const region = document.getElementById(line.getAttribute('aria-controls') ?? '')!
    expect(region.textContent).not.toMatch(/process=|observed_bytes|facility_gaps/u)
    expect(region.querySelector('.omne-process-note')?.textContent).toBe('退出码 0 · 84 毫秒')
    const surfaces = [...region.querySelectorAll('pre')].map(pre => pre.textContent)
    expect(surfaces).toEqual(['pnpm build', 'build 01/48  ok\nbuild 02/48  ok'])
  })

  it('ends the line with what the call came to, where its tool said so', () => {
    const failed = ENVELOPE.replace('"code":0', '"code":1')
    for (const [text, brief, state] of [
      [ENVELOPE, '12 条都过', false],
      [failed, '12 条里 3 条没过', true],
    ] as const) {
      render(
        <ShellCall subject={{ ...subject('completed', text), brief }} generic={() => '通用'} />,
      )
      const line = screen.getByRole('button', { name: /Shell/ })
      expect(line.querySelector('.omne-process-word')?.textContent).toBe(brief)
      expect(line.querySelector('[data-state-word]') !== null).toBe(state)
      cleanup()
    }
    render(<ShellCall subject={subject('completed', ENVELOPE)} generic={() => '通用'} />)
    expect(document.querySelector('.omne-process-word')).toBeNull()
  })

  it('says a failed command failed, one whose end is not known as not known; a call still going or not read as the envelope keeps the generic line', () => {
    render(
      <ShellCall
        subject={subject('completed', ENVELOPE.replace('"code":0', '"code":2'))}
        generic={() => '通用'}
      />,
    )
    expect(screen.getByRole('button', { name: /Shell/ }).textContent).toBe(
      'Shell跑一遍构建execute pnpm build失败',
    )
    cleanup()
    const lost = ENVELOPE.replace(
      'completed exit={"kind":"code","code":0} duration_ms=84',
      'unknown reason=lost observed_duration_ms=9',
    )
    render(<ShellCall subject={subject('completed', lost)} generic={() => '通用'} />)
    const unknown = screen.getByRole('button', { name: /Shell/ })
    expect(unknown.textContent).toBe('Shell跑一遍构建execute pnpm build结果不明')
    expect(unknown.querySelector('[data-state-word]')?.getAttribute('data-state-word')).toBe(
      'unknown',
    )
    cleanup()
    render(<ShellCall subject={subject('working', null)} generic={() => '通用'} />)
    expect(document.body.textContent).toBe('通用')
    cleanup()
    render(<ShellCall subject={subject('completed', 'plain text')} generic={() => '通用'} />)
    expect(document.body.textContent).toBe('通用')
  })
})
