import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { createDenials, heardIn } from '../src/macos-seatbelt/denials.ts'
import type { Area } from '../src/rules.ts'

const MARK = 'abcdef0123456789abcd'
const entry = (said: string, tag = `${MARK}/outside`) =>
  JSON.stringify({ eventMessage: `${said}\n${tag}` })
const heard = (operation: string, tag?: string) =>
  heardIn(entry(`Sandbox: some prog(12) deny(1) ${operation}`, tag))?.act

describe('one entry of the log', () => {
  it.each([
    ['file-write-create /a b/c', { doing: 'write', path: '/a b/c' }],
    ['forbidden-link-priv<file-write*> /a /b', { doing: 'write', path: '/a /b' }],
    ['file-read-data /a', { doing: 'read', path: '/a' }],
    ['file-test-existence /a', { doing: 'read', path: '/a' }],
    ['network-outbound /var/run/docker.sock', { doing: 'socket', path: '/var/run/docker.sock' }],
    ['network-outbound /private/var/run/mDNSResponder', { doing: 'connect', to: '*:53' }],
    ['network-outbound remote:*:443', { doing: 'connect', to: '*:443' }],
    ['mach-lookup com.apple.SecurityServer', { doing: 'service', name: 'the keychain' }],
    ['mach-lookup com.apple.trustd.agent', undefined],
    ['process-info-pidinfo pgrp [node(1)]', undefined],
  ])('reads %s', (operation, act) => {
    expect(heard(operation)).toEqual(act)
  })

  it('takes a port of this machine by the rule that closed it', () => {
    expect(heard('network-outbound remote:*:5432', `${MARK}/port`)).toEqual({
      doing: 'connect',
      to: 'localhost:5432',
    })
  })

  it('takes the last line for the mark, whatever a name of a file holds', () => {
    const said = 'Sandbox: cat(1) deny(1) file-read-data /a\nffffffffffffffffffff/outside'
    expect(heardIn(entry(said))).toMatchObject({ mark: MARK, act: { path: expect.any(String) } })
  })

  it('takes nothing that is no entry', () => {
    for (const line of ['', 'Filtering the log', '{', '{}', entry('no such thing')])
      expect(heardIn(line)).toBeUndefined()
  })
})

describe('what is told of one sandbox', () => {
  function listening() {
    const out = new PassThrough()
    const child = Object.assign(new EventEmitter(), { stdout: out, kill: () => true })
    const denials = createDenials('abcdef01', () => child as unknown as ChildProcess)
    const say = async (operation: string, mark = MARK) => {
      out.write(`${entry(`Sandbox: p(1) deny(1) ${operation}`, `${mark}/outside`)}\n`)
      await new Promise(settle => setImmediate(settle))
    }
    return { denials, out, say }
  }

  it('is not observed until this machine told anything at all, and not once it stopped', async () => {
    const { denials, out, say } = listening()
    const { denied: told } = denials.follow(MARK, [])
    expect(await told(false)).toEqual({ kind: 'not-observed' })
    await say('file-write-create /a', 'abcdef01ffffffffffff')
    expect(await told(false)).toEqual({ kind: 'seen', what: [] })
    expect(await told(true)).toEqual({ kind: 'not-observed' })
    out.end()
    await new Promise(settle => setImmediate(settle))
    expect(await told(false)).toEqual({ kind: 'not-observed' })
  })

  it('is its own, each thing once, since it was last asked, and waits for the last of a failure', async () => {
    const { denials, say } = listening()
    const { denied: told } = denials.follow(MARK, [])
    await say('file-write-create /a')
    await say('file-write-create /a')
    await say('file-write-create /b', 'abcdef01ffffffffffff')
    const asked = told(true)
    await say('file-write-create /c')
    expect(await asked).toEqual({
      kind: 'seen',
      what: [
        { doing: 'write', path: '/a' },
        { doing: 'write', path: '/c' },
      ],
    })
    expect(await told(false)).toEqual({ kind: 'seen', what: [] })
  })

  it('names a place out of sight and nothing in it, and is silent where nothing is', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'denials-')))
    try {
      await writeFile(join(root, 'login'), '')
      const areas: Area[] = [
        { path: '/', as: 'outside' },
        { path: join(root, 'keys'), as: 'refused' },
        { path: join(root, 'login'), as: 'absent' },
        { path: join(root, 'none'), as: 'absent' },
        { path: join(root, 'work'), as: 'write' },
      ]
      const { denials, say } = listening()
      const { denied: told } = denials.follow(MARK, areas)
      await mkdir(join(root, 'desk'))
      for (const path of [
        'keys/id',
        'login',
        'none',
        'plan.md',
        'no-plan.md',
        'desk/new.md',
        'no-desk/new.md',
      ])
        await say(`file-test-existence ${join(root, path)}`)
      await writeFile(join(root, 'plan.md'), '')
      expect(await told(false)).toEqual({
        kind: 'seen',
        what: [
          { doing: 'read', path: join(root, 'keys'), secret: true },
          { doing: 'read', path: join(root, 'login'), secret: true },
          { doing: 'read', path: join(root, 'plan.md') },
          { doing: 'read', path: join(root, 'desk/new.md') },
        ],
      })
    } finally {
      await rm(root, { recursive: true })
    }
  })
})
