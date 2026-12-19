import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { exampleOf, putExample, startShell } from '@omne-harness/shell-contract/testing'
import {
  notificationEntry,
  notificationObjectPicker,
  type NotificationEntrySubject,
  type ObjectPickerSubject,
} from '../src/points.ts'

it('the example of a row of the inbox draws the title and the level of the notification', async () => {
  const { shell } = await startShell()
  notificationEntry.declare(shell)
  await putExample(shell, notificationEntry.contract, { React })
  const { key } = exampleOf(notificationEntry.contract).member
  const subject = { source: key, title: '日报写好了', level: 'weak' } as NotificationEntrySubject
  const drawn = notificationEntry.draw(shell, key, subject, () => 'generic')
  expect(renderToStaticMarkup(<>{drawn}</>)).toBe('<div><strong>日报写好了</strong> weak</div>')
  expect(notificationEntry.contract.gives).toContain('the subject (one notification of the inbox:')
})

it('the example of a picker shows what is picked and hands back the object the person chose', async () => {
  const { shell } = await startShell()
  notificationObjectPicker.declare(shell)
  await putExample(shell, notificationObjectPicker.contract, { React })
  const { key } = exampleOf(notificationObjectPicker.contract).member
  const picked: string[] = []
  const subject: ObjectPickerSubject = {
    tenant: 't',
    type: 'post',
    picked: null,
    pick: chosen => picked.push(chosen),
  }
  const drawn = notificationObjectPicker.draw(shell, key, subject, () => 'none')
  expect(renderToStaticMarkup(<>{drawn}</>)).toBe('<button>挑一个</button>')
  expect(notificationObjectPicker.draw(shell, 'no.such.source', subject, () => 'none')).toBe('none')
})
