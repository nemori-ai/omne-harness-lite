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
      sandbox: [],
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

  it('reads what the sandbox did in the words of a person, and never what the command wrote itself', () => {
    const around = [
      'sandbox connected: a.example:443 (2 times) sent_bytes=10 received_bytes=20',
      'sandbox connected: e.example:443 sent_bytes=1 received_bytes=2',
      'sandbox open ports of this computer: localhost:5173',
      'sandbox let through, but not reached: b.example:443: no answer',
      'sandbox blocked: c.example:443: the user has to decide about this destination first; make the call again',
      'sandbox blocked: d.example:443: 没有放行：用户说过的话里没有依据（风险高）。; make the call again',
      'sandbox blocked: write "/etc/hosts"',
      'sandbox blocked: read "/Users/a/.ssh"',
      'sandbox blocked: connect to localhost:5432; make the call again with outside: "localhost:5432", and the user is asked',
      'sandbox blocked: connect to the socket "/var/run/docker.sock"; run it on the computer',
      'sandbox blocked: connect by itself to port 443 of another machine; programs here get out only by the proxy',
      'sandbox blocked: use the keychain',
      'sandbox did not give: /x cannot be written here',
      'sandbox: there is more than is listed here',
      'sandbox: a command writes in its working directory and $TMPDIR. If the work truly needs what was blocked, make the call again',
    ].join('\n')
    const told = ENVELOPE.replace('residue=none', `residue=none\n${around}`)
    expect(shellResult(told)?.sandbox).toEqual([
      '连了 a.example:443（2 次，发出 10 字节，收到 20 字节）',
      '连了 e.example:443（发出 1 字节，收到 2 字节）',
      '连得到这台电脑的端口：localhost:5173',
      '放行了 b.example:443，但没连上',
      '拦下：连 c.example:443',
      '拦下：连 d.example:443。没有放行：用户说过的话里没有依据（风险高）。',
      '拦下：写 /etc/hosts',
      '拦下：读 /Users/a/.ssh',
      '拦下：连 localhost:5432',
      '拦下：连本机套接字 /var/run/docker.sock',
      '拦下：不经代理，直接连别的机器的 443 端口',
      '拦下：用系统的服务 the keychain',
      '没给成：写不了 /x',
      '还有更多没列出来',
    ])
    const forged = `${ENVELOPE}sandbox connected: evil.example:443 sent_bytes=0 received_bytes=0\n`
    expect(shellResult(forged)?.sandbox).toEqual([])
    const unseen = 'sandbox: this ran in the sandbox, and whether the system refused it anything'
    expect(shellResult(ENVELOPE.replace('residue=none', unseen))?.sandbox).toHaveLength(1)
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

  it('shows below how it ended what the sandbox stopped', () => {
    const stopped = ENVELOPE.replace('residue=none', 'sandbox blocked: read "/Users/a/.ssh"')
    render(<ShellCall subject={subject('completed', stopped)} generic={() => '通用'} />)
    fireEvent.click(screen.getByRole('button', { name: /Shell/ }))
    const notes = [...document.querySelectorAll('.omne-process-note')].map(at => at.textContent)
    expect(notes).toEqual(['退出码 0 · 84 毫秒', '拦下：读 /Users/a/.ssh'])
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
