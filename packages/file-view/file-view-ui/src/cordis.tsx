import { serviceKey } from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import type { FileViewHost } from './host.ts'
import type { DeviceDrafts } from './model/device-drafts.ts'
import type { DraftMarks } from './model/draft-shelf.ts'
import { FileDesk } from './model/file-desk.ts'
import { FileView, type ShownFile } from './view/file-view.tsx'

export type { FileViewHost, PdfData, PrintDocument, RunDocument } from './host.ts'
export { databaseDrafts, type DeviceDrafts } from './model/device-drafts.ts'
export type { DraftMarks, DraftPlace } from './model/draft-shelf.ts'
export type { ShownFile } from './view/file-view.tsx'

/** Draws a file for whoever has a place to show one, and tells which files have a draft. */
export type FileViewer = Readonly<{
  draw: (file: ShownFile) => ReactNode
  drafts: DraftMarks
}>

export const fileViewerKey = serviceKey<FileViewer>('file-view.viewer')

export type FileViewUiOptions = FileViewHost &
  Readonly<{
    maxBytes?: number
    /** Where drafts are kept on this device, apart for each person who signs in. Without it they last as long as the
     * window. */
    drafts?: DeviceDrafts
    /** How often one press of save may write anew while others keep changing the file. */
    mostWrites?: number
  }>

const contributeSave = (shell: ShellService, desk: FileDesk): void => {
  shell.contribute('actions', {
    id: 'file-view.save',
    title: '保存文件',
    group: '文件',
    kind: 'ui',
    order: 1,
    keys: [{ chord: 'Mod+S', layer: 'global' }],
    available: () => desk.inSight() !== undefined || '没有打开着能改的文件',
    run: () => desk.inSight()?.save(),
  })
}

export function createFileViewUiModule({
  maxBytes,
  drafts,
  mostWrites,
  ...host
}: FileViewUiOptions = {}) {
  return defineUiModule({
    name: 'file-view-ui',
    needs: {},
    apply(shell, _needs, provide) {
      const limit = maxBytes === undefined ? {} : { maxBytes }
      const desk = new FileDesk({ drafts, mostWrites, person: shell.scope })
      contributeSave(shell, desk)
      provide(fileViewerKey, {
        draw: file => <FileView {...file} host={host} desk={desk} {...limit} />,
        drafts: desk.marks,
      })
    },
  })
}
