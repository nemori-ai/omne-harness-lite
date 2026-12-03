// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { MediaPile } from '../src/index.ts'

afterEach(cleanup)

const items = ['a', 'b', 'c', 'd'].map(key => ({
  key,
  content: <button type="button">图 {key}</button>,
}))

const stage = () => document.querySelector<HTMLElement>('.omne-media-pile-stage')
const front = () =>
  [...document.querySelectorAll<HTMLElement>('.omne-media-pile-card')].find(
    card => card.dataset['depth'] === '0',
  )

it('收着时是一叠：最上那张露全，后面的错开，计数与展开在旁边的药丸里', () => {
  render(<MediaPile items={items} label="4 张图" />)
  expect(stage()?.dataset['count']).toBe('4')
  expect(document.querySelectorAll('.omne-media-pile-card')).toHaveLength(4)
  expect(front()?.textContent).toBe('图 a')
  expect(document.querySelector('.omne-media-pile-count')?.textContent).toBe('4')
  expect(screen.getByRole('button', { name: '展开这 4 张图' })).toBeTruthy()
})

it('左右键与横向滑动原地翻看，计数写成第几张', () => {
  render(<MediaPile items={items} label="4 张图" />)
  fireEvent.keyDown(stage()!, { key: 'ArrowRight' })
  expect(front()?.textContent).toBe('图 b')
  expect(document.querySelector('.omne-media-pile-count')?.textContent).toBe('2/4')
  fireEvent.keyDown(stage()!, { key: 'ArrowLeft' })
  fireEvent.keyDown(stage()!, { key: 'ArrowLeft' })
  expect(front()?.textContent).toBe('图 d')
  fireEvent.wheel(stage()!, { deltaX: 60, deltaY: 0 })
  expect(front()?.textContent).toBe('图 a')
})

it('点药丸展开每一张，再点收起回到一叠；展开时计数回到总数', () => {
  render(<MediaPile items={items} label="4 张图" />)
  fireEvent.click(screen.getByRole('button', { name: '展开这 4 张图' }))
  expect(document.querySelector('.omne-media-pile-open')?.children).toHaveLength(4)
  expect(document.querySelectorAll('.omne-media-pile-card')).toHaveLength(4)
  expect(document.querySelector('.omne-media-pile-count')?.textContent).toBe('4')
  fireEvent.click(screen.getByRole('button', { name: '收起这 4 张图' }))
  expect(stage()?.dataset['count']).toBe('4')
})

it('焦点在最上那张里时连按右键接着翻，翻走的那张卸掉了焦点也还在一叠上', () => {
  const many = Array.from({ length: 6 }, (_, at) => ({
    key: String(at),
    content: <button type="button">图 {String(at)}</button>,
  }))
  render(<MediaPile items={many} label="6 张图" />)
  const first = screen.getByRole('button', { name: '图 0' })
  first.focus()
  fireEvent.keyDown(first, { key: 'ArrowRight' })
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
  expect(document.activeElement).toBe(stage())
  expect(document.querySelector('.omne-media-pile-count')?.textContent).toBe('3/6')
  expect(front()?.textContent).toBe('图 2')
})

it('多于四张时只挂四张（最上那张加后面三张），不是全挂出来', () => {
  const many = Array.from({ length: 30 }, (_, at) => ({
    key: String(at),
    content: <span>图 {String(at)}</span>,
  }))
  render(<MediaPile items={many} label="30 张图" />)
  expect(document.querySelectorAll('.omne-media-pile-card')).toHaveLength(4)
  expect(document.querySelector('.omne-media-pile-count')?.textContent).toBe('30')
})
