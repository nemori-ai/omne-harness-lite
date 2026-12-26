import type { BrowserTabView } from '@omne-harness/browser-protocol'
import { expect, it } from 'vitest'
import { calling, Looks, shownOf } from '@omne-harness/ui-kit'
import { openedByPerson, TABS } from '../src/model/looks.ts'
import { agentTab, cardTab, held } from './fixtures/client.ts'

const tab = (name: string, more: object = {}) =>
  ({ ...agentTab, tab: name, ...more }) as BrowserTabView
const busy = (name: string) => tab(name, { busy: true })
const waiting = (name: string) => ({ ...cardTab, tab: name })

it('goes where the agent goes: a tab that waits for the person first, then one it is at work in, and stays while that still holds', () => {
  const shown = (tabs: BrowserTabView[], before: string | null = null) =>
    shownOf(tabs, null, before, TABS)?.tab
  expect(shown([])).toBeUndefined()
  expect(shown([tab('a'), tab('b')])).toBe('b')
  expect(shown([tab('a'), tab('b')], 'a')).toBe('a')
  expect(shown([busy('a'), tab('b')], 'b')).toBe('a')
  expect(shown([busy('a'), busy('b')])).toBe('b')
  expect(shown([busy('a'), busy('b')], 'a')).toBe('a')
  expect(shown([waiting('a'), busy('b')], 'b')).toBe('a')
  expect(shown([waiting('a'), waiting('b')], 'b')).toBe('b')
})

it('stays on the tab the person picked while it is open, and says which one calls', () => {
  const tabs = [tab('a'), busy('b')]
  expect(shownOf(tabs, 'a', null, TABS)?.tab).toBe('a')
  expect(calling(tabs, 'a', TABS)?.tab).toBe('b')
  expect(shownOf([busy('b')], 'a', 'a', TABS)?.tab).toBe('b')
})

it('knows a tab a page opened under the hands of the person from one the agent opened', () => {
  const before = [tab('a', { hold: held() })]
  expect(openedByPerson([...before, tab('b')], before)).toBeUndefined()
  expect(openedByPerson([...before, waiting('b')], before)).toBeUndefined()
  expect(openedByPerson([...before, tab('b', { hold: held() })], before)?.tab).toBe('b')
  expect(openedByPerson(before, before)).toBeUndefined()
})

it('keeps what was picked by session, and tells once when it changes', () => {
  const looks = new Looks()
  let told = 0
  const stop = looks.subscribe(() => (told += 1))
  looks.pick('s1', 'a')
  looks.pick('s1', 'a')
  expect([looks.of('s1'), looks.of('s2'), told]).toEqual(['a', null, 1])
  looks.pick('s1', null)
  stop()
  looks.pick('s1', 'b')
  expect(told).toBe(2)
})
