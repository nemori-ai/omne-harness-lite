// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { utils, write } from 'xlsx'
import type { PrintDocument } from '../src/model/preview-document.ts'
import { OfficePreview } from '../src/view/office-preview.tsx'

afterEach(cleanup)
it('windows large worksheets and exports the complete workbook only when explicitly selected', async () => {
  const book = utils.book_new()
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet(
      Array.from({ length: 51 }, (_, row) =>
        Array.from({ length: 21 }, (_, column) => `R${row + 1}C${column + 1}`),
      ),
    ),
    'Wide',
  )
  utils.book_append_sheet(book, utils.aoa_to_sheet([['Second sheet value']]), 'Other')
  const bytes = new Uint8Array(write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)
  const print = vi.fn<PrintDocument>(async () => ({ kind: 'saved' as const }))
  render(
    <OfficePreview
      bytes={bytes}
      mediaType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      name="book.xlsx"
      print={print}
    />,
  )
  await screen.findByText('R1C1')
  expect(screen.queryByText('R51C1')).toBeNull()
  expect(screen.queryByText('R1C21')).toBeNull()
  expect(document.querySelectorAll('td').length).toBeLessThanOrEqual(1050)
  fireEvent.keyDown(screen.getByRole('button', { name: '导出 PDF' }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitem', { name: '导出当前范围 PDF' }))
  await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
  expect(print.mock.calls[0]?.[0].html).not.toContain('R51C1')
  fireEvent.keyDown(screen.getByRole('button', { name: '导出 PDF' }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitem', { name: '导出整份工作簿 PDF' }))
  await waitFor(() => expect(print).toHaveBeenCalledTimes(2))
  expect(print.mock.calls[1]?.[0].html).toContain('R51C1')
  expect(print.mock.calls[1]?.[0].html).toContain('Second sheet value')
  fireEvent.click(screen.getByRole('button', { name: 'Other' }))
  expect(screen.getByRole('button', { name: 'Other' }).getAttribute('aria-current')).toBe('true')
  expect(screen.getByText('Second sheet value')).toBeTruthy()
  expect(screen.queryByText('R1C1')).toBeNull()
})
