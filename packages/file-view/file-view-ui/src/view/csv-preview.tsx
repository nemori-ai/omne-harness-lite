import { PreviewTools } from './preview-tools.tsx'
import { useMemo, useRef } from 'react'
import { csvRows } from '../model/csv.ts'
import { decodedText } from './decoded.ts'
import { ExportPdfButton, usePdfExport } from './pdf-export.tsx'
import { useChosenReading } from './use-chosen-reading.ts'
import type { WholeViewProps } from './whole-view.ts'

/** The rows drawn at most: a longer table says how many it has and where the rest is. */
export const DRAWN_ROWS = 1000

/** A CSV file as a table: the first row heads it. */
export function CsvPreview({ bytes, file: { name }, choose, host }: WholeViewProps) {
  const article = useRef<HTMLElement>(null)
  const exporting = usePdfExport(host.printDocument)
  const text = useMemo(() => decodedText(bytes), [bytes])
  const rows = useMemo(() => (text === null ? null : csvRows(text)), [text])
  useChosenReading(article, text, choose)
  if (rows === null) return <p role="status">文件无法解码。</p>
  if (rows.length === 0) return <p role="status">这份表格是空的。</p>
  const [head = [], ...body] = rows
  const width = Math.max(...rows.slice(0, DRAWN_ROWS + 1).map(row => row.length))
  const columns = Array.from({ length: width }, (_, index) => index)
  const drawn = body.slice(0, DRAWN_ROWS)
  return (
    <>
      {exporting.offered && (
        <PreviewTools>
          <ExportPdfButton
            exporting={exporting}
            onClick={() =>
              void exporting.run(() =>
                article.current === null
                  ? undefined
                  : { html: article.current.innerHTML, displayName: name },
              )
            }
          />
        </PreviewTools>
      )}
      {exporting.receipt}
      <article ref={article} aria-label={name} className="omne-media-document omne-media-csv">
        {body.length > drawn.length ? (
          <p role="status" className="omne-media-csv-count">
            共 {body.length} 行，这里画出前 {drawn.length} 行；全部内容用「取回」保存原件。
          </p>
        ) : null}
        <table>
          <thead>
            <tr>
              {columns.map(column => (
                <th key={column} scope="col">
                  {head[column] ?? ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {drawn.map((row, index) => (
              <tr key={index}>
                {columns.map(column => (
                  <td key={column}>{row[column] ?? ''}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </article>
    </>
  )
}
