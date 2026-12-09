import { projectTable, serializeTable } from '@ai-markdown/core/components'
import { useEffect, useRef, useState, type ComponentProps } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../controls/dropdown-menu.tsx'
import { CopyIcon, DoneIcon, DownloadIcon } from '../icons/index.ts'
import { FullscreenIcon } from '../icons/kit-only.ts'
import { IconButton } from '../patterns/icon-button.tsx'
import type { HastElement } from './code-block.tsx'
import { ProseFullscreen } from './fullscreen.tsx'
import { saveFile } from './save-file.ts'
import { useWords } from './words.ts'

export type ProseTableProps = ComponentProps<'table'> & { readonly node?: HastElement | undefined }

type Rows = readonly (readonly string[])[]

const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll(/\r?\n/g, ' ')

export function tableMarkdown(rows: Rows): string {
  const [head = [], ...body] = rows
  const line = (row: readonly string[]) => `| ${row.map(cell).join(' | ')} |`
  return [line(head), line(head.map(() => '---')), ...body.map(line)].join('\n')
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}

const escaped = (text: string): string => text.replaceAll(/[&<>"]/g, found => ESCAPES[found]!)

export function tableHtml(rows: Rows): string {
  const [head = [], ...body] = rows
  const line = (row: readonly string[], tag: 'th' | 'td') =>
    `<tr>${row.map(text => `<${tag}>${escaped(text)}</${tag}>`).join('')}</tr>`
  return `<table><thead>${line(head, 'th')}</thead><tbody>${body.map(row => line(row, 'td')).join('')}</tbody></table>`
}

async function writeTable(text: string, html: string): Promise<void> {
  if (typeof ClipboardItem === 'undefined' || typeof navigator.clipboard.write !== 'function') {
    await navigator.clipboard.writeText(text)
    return
  }
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/plain': new Blob([text], { type: 'text/plain' }),
      'text/html': new Blob([html], { type: 'text/html' }),
    }),
  ])
}

const CONFIRMATION_MS = 1500

function useFocusBackForKeys() {
  const pointed = useRef(false)
  return {
    onPointerDownCapture: () => void (pointed.current = true),
    onKeyDownCapture: () => void (pointed.current = false),
    onPointerDownOutside: () => void (pointed.current = true),
    onCloseAutoFocus: (event: Event) => {
      if (pointed.current) event.preventDefault()
      pointed.current = false
    },
  }
}

function TableActions({ rows }: { readonly rows: Rows }) {
  const words = useWords()
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')
  const revert = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(revert.current), [])

  const copy = async (text: string): Promise<void> => {
    let done = false
    try {
      await writeTable(text, tableHtml(rows))
      done = true
    } catch {
      done = false
    }
    setCopied(done ? 'copied' : 'failed')
    clearTimeout(revert.current)
    revert.current = setTimeout(() => setCopied('idle'), CONFIRMATION_MS)
  }
  const copyMenu = useFocusBackForKeys()
  const downloadMenu = useFocusBackForKeys()
  const copyLabel =
    copied === 'copied' ? words.copied : copied === 'failed' ? words.copyFailed : words.copyTable

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={copyLabel} size="icon-compact">
            {copied === 'copied' ? (
              <DoneIcon aria-hidden="true" />
            ) : (
              <CopyIcon aria-hidden="true" />
            )}
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" {...copyMenu}>
          <DropdownMenuItem onSelect={() => void copy(serializeTable(rows, ','))}>
            {words.copyTableAsCsv}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copy(serializeTable(rows, '\t'))}>
            {words.copyTableAsTsv}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copy(tableMarkdown(rows))}>
            {words.copyTableAsMarkdown}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={words.downloadTable} size="icon-compact">
            <DownloadIcon aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" {...downloadMenu}>
          <DropdownMenuItem
            onSelect={() => saveFile(serializeTable(rows, ','), 'table.csv', 'text/csv')}
          >
            {words.downloadTableAsCsv}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => saveFile(tableMarkdown(rows), 'table.md', 'text/markdown')}
          >
            {words.downloadTableAsMarkdown}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

export function ProseTable({ node, children, ...props }: ProseTableProps) {
  const words = useWords()
  const [whole, setWhole] = useState(false)
  const rows = projectTable(node).rows

  return (
    <div className="omne-table">
      <div className="omne-table-actions">
        {rows === undefined ? null : <TableActions rows={rows} />}
        <IconButton label={words.fullscreen} size="icon-compact" onClick={() => setWhole(true)}>
          <FullscreenIcon aria-hidden="true" />
        </IconButton>
      </div>
      <div className="omne-table-scroll">
        <table {...props}>{children}</table>
      </div>
      <ProseFullscreen
        open={whole}
        onOpenChange={setWhole}
        title={words.tableTitle}
        actions={rows === undefined ? null : <TableActions rows={rows} />}
      >
        <div className="omne-table">
          <div className="omne-table-scroll">
            <table {...props}>{children}</table>
          </div>
        </div>
      </ProseFullscreen>
    </div>
  )
}
