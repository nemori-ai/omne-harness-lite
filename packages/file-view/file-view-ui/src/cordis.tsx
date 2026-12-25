import { serviceKey } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import type { FileViewHost } from './host.ts'
import { FileView, type ShownFile } from './view/file-view.tsx'

export type { FileViewHost, PdfData, PrintDocument, RunDocument } from './host.ts'
export type { ShownFile } from './view/file-view.tsx'

/** Draws a file for whoever has a place to show one. */
export type FileViewer = Readonly<{ draw: (file: ShownFile) => ReactNode }>

export const fileViewerKey = serviceKey<FileViewer>('file-view.viewer')

export type FileViewUiOptions = FileViewHost & Readonly<{ maxBytes?: number }>

export function createFileViewUiModule({ maxBytes, ...host }: FileViewUiOptions = {}) {
  return defineUiModule({
    name: 'file-view-ui',
    needs: {},
    apply(_shell, _needs, provide) {
      const limit = maxBytes === undefined ? {} : { maxBytes }
      provide(fileViewerKey, {
        draw: file => <FileView key={file.source.identity} {...file} host={host} {...limit} />,
      })
    },
  })
}
