import { projectTable, serializeTable } from '@ai-markdown/core/components'
import { useEffect, useRef, useState, type ComponentProps } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../controls/dropdown-menu.tsx'
import { CopyIcon, DoneIcon, DownloadIcon } from '../icons/index.ts'
import { IconButton } from '../patterns/icon-button.tsx'
import type { HastElement } from './code-block.tsx'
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

const CONFIRMATION_MS = 1500

export function ProseTable({ node, children, ...props }: ProseTableProps) {
  const words = useWords()
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')
  const revert = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(revert.current), [])
  const projected = projectTable(node)
  const rows = projected.rows

  const copy = async (text: string): Promise<void> => {
    let done = false
    try {
      await navigator.clipboard.writeText(text)
      done = true
    } catch {
      done = false
    }
    setCopied(done ? 'copied' : 'failed')
    clearTimeout(revert.current)
    revert.current = setTimeout(() => setCopied('idle'), CONFIRMATION_MS)
  }
  const copyLabel =
    copied === 'copied' ? words.copied : copied === 'failed' ? words.copyFailed : words.copyTable

  return (
    <div className="omne-table">
      {rows === undefined ? null : (
        <div className="omne-table-actions">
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
            <DropdownMenuContent align="end">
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
            <DropdownMenuContent align="end">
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
        </div>
      )}
      <div className="omne-table-scroll">
        <table {...props}>{children}</table>
      </div>
    </div>
  )
}
