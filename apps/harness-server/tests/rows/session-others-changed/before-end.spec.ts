import { readFileSync } from 'node:fs'
import type { TenantId } from '@omne-harness/legal-identity'
import type { BroughtIn } from '@omne-harness/session-adapters'
import { expect, it } from 'vitest'
import { BEFORE_END, beforeEnd } from '../../../src/rows/session-others-changed/before-end.ts'
import { instancesOf } from '../../../src/rows/session-others-changed/ports.ts'

const access = { principal: 'agent', tenant: {} as TenantId }
const { signal } = new AbortController()
const ending = (kind: string) => ({ subject: { proposed: { kind } } }) as never
const config = JSON.parse(
  readFileSync(new URL('../../../config/serve.distribution.json', import.meta.url), 'utf8'),
) as { rows: { id: string; config: { declared?: string[] } }[] }

it('is asked first and last of all the release declares, so nothing that takes minutes comes after it', () => {
  const declared = config.rows.find(({ id }) => id === 'system-extensions')?.config.declared
  expect(declared?.[0]).toBe(BEFORE_END[0])
  expect(declared?.at(-1)).toBe(BEFORE_END[1])
  expect(declared?.length).toBeGreaterThan(2)
})

it('vetoes the end only when the session was told something, and holds it up for nothing else', async () => {
  for (const name of BEFORE_END) {
    const answered = async (answer: BroughtIn | 'away') => {
      const provider = beforeEnd(name, () => (answer === 'away' ? undefined : async () => answer))
      const [member] = provider.members
      expect(member?.declaration).toMatchObject({ position: 'before_terminal', onError: 'ignore' })
      const result = await provider.invoke(access, member!, ending('complete'), signal)
      return result.kind === 'output' ? (result.value as { kind: string }).kind : result.kind
    }
    expect(await answered('told')).toBe('veto')
    for (const other of ['nothing', 'not-asked', 'away'] as const)
      expect(await answered(other)).toBe('observed')
  }
})

it('asks as the end of a round that is complete, with the signal of who asks; one that failed is not asked about', async () => {
  const asked: unknown[] = []
  const provider = beforeEnd(BEFORE_END[0], () => async input => (asked.push(input), 'told'))
  const [member] = provider.members
  const complete = await provider.invoke(access, member!, ending('complete'), signal)
  expect(complete).toMatchObject({ value: { kind: 'veto' } })
  const failed = await provider.invoke(access, member!, ending('fail'), signal)
  expect(failed).toMatchObject({ value: { kind: 'observed' } })
  expect(asked).toEqual([{ ...access, signal, before: 'end' }])
})

it('looks in each workspace a session has attached and can use, by the instance, and in nothing else', () => {
  const files = { read: ['/a', '/b'] }
  expect(
    instancesOf({
      state: 'attached',
      workspace: 'wsp_1',
      instance: 'wsi_1',
      directory: '/a',
      files,
    }),
  ).toEqual([{ workspace: 'wsp_1', instance: 'wsi_1', name: 'wsp_1', root: '/a', files }])
  const place = {
    member: 'm1',
    name: 'shop',
    purpose: '',
    main: true,
    writable: true,
    state: 'usable' as const,
    directory: '/a',
    files,
    ref: { kind: 'workspace', identity: 'wsp_1', scope: { instance: 'wsi_1' } },
  }
  const places = [
    place,
    {
      ...place,
      member: 'm2',
      name: 'docs',
      writable: false,
      directory: '/b',
      ref: { kind: 'workspace', identity: 'wsp_2', scope: { instance: 'wsi_2' } },
    },
    { ...place, member: 'm3', name: 'notes', ref: { kind: 'directory', identity: '/c' } },
    { ...place, member: 'm4', state: 'missing' as const, reason: 'gone' },
  ]
  expect(instancesOf({ state: 'drb', drb: 'drb_1', places, files } as never)).toMatchObject([
    { instance: 'wsi_1', name: 'shop', root: '/a' },
    { instance: 'wsi_2', name: 'docs', root: '/b' },
  ])
  expect(instancesOf({ state: 'default', directory: '/a', files })).toEqual([])
})
