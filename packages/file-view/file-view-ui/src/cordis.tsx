import { needPoint, serviceKey, type ServiceKey } from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import type { AsleepPlugins, FileViewHost } from './host.ts'
import type { DeviceDrafts } from './model/device-drafts.ts'
import type { DraftMarks } from './model/draft-shelf.ts'
import { FileDesk } from './model/file-desk.ts'
import { heldUntilKept } from './model/held-window.ts'
import type { DeviceText } from './model/picks.ts'
import { followSettings, type SettingsKeeper } from './model/saving-settings.ts'
import type { FrontFile } from './model/sights.ts'
import { offerOf } from './model/view-offer.ts'
import { fileViews } from './view-point.ts'
import { OFFICIAL_VIEWS } from './view/official-views.tsx'
import { FileCompare, type ComparedFiles } from './view/file-compare.tsx'
import { FileView, type ShownFile } from './view/file-view.tsx'

export type {
  AddressOf,
  AsleepPlugin,
  AsleepPlugins,
  AsleepRead,
  FileViewHost,
  PdfData,
  PrintDocument,
  RunDocument,
} from './host.ts'
export type { DeviceText } from './model/picks.ts'
export type { FrontFile, SeenChosen, SeenNow } from './model/sights.ts'
export {
  fileViews,
  type Chosen,
  type ComparedWith,
  type FileDraftPort,
  type FileView as FileDrawing,
  type FileViewGiven,
  type FileViewSays,
} from './view-point.ts'
export { databaseDrafts, type DeviceDrafts } from './model/device-drafts.ts'
export type { DraftMarks, DraftPlace } from './model/draft-shelf.ts'
export type { ComparedFiles } from './view/file-compare.tsx'
export type { ShownFile } from './view/file-view.tsx'

/** Draws a file for whoever has a place to show one, and tells which files have a draft. */
export type FileViewer = Readonly<{
  draw: (file: ShownFile) => ReactNode
  compare: (two: ComparedFiles) => ReactNode
  drafts: DraftMarks
  front: FrontFile
}>

export const fileViewerKey = serviceKey<FileViewer>('file-view.viewer')

export type FileViewUiOptions = FileViewHost &
  Readonly<{
    maxBytes?: number
    /** Where drafts are kept on this device, apart for each person who signs in. Without it they last as long as the
     * window. */
    drafts?: DeviceDrafts
    /** Takes the answer to whether all that was typed is kept outside the window, to wait for before that goes. */
    leaving?: (allKept: () => Promise<boolean>) => () => void
    /** Whoever keeps what a person set. Without it, or while it is not there, the defaults hold. */
    settings?: ServiceKey<SettingsKeeper>
    picks?: DeviceText
    /** What two versions of a kind of file are compared in, apart from what one is opened in. */
    comparePicks?: DeviceText
    asleep?: ServiceKey<AsleepPlugins>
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
  leaving,
  settings,
  picks,
  comparePicks,
  asleep,
  ...host
}: FileViewUiOptions = {}) {
  return defineUiModule({
    name: 'file-view-ui',
    needs: {
      keeper: needPoint(settings, { optional: true }),
      asleep: needPoint(asleep, { optional: true }),
    },
    apply(shell, { keeper, asleep: sleepers }, provide) {
      fileViews.declare(shell)
      for (const { keys, view } of OFFICIAL_VIEWS) fileViews.put(shell, keys, view, { lock: true })
      const offer = offerOf(shell)
      const limit = maxBytes === undefined ? {} : { maxBytes }
      const { mostWrites, stop } = followSettings(keeper, shell.scope)
      const desk = new FileDesk({ drafts, mostWrites, person: shell.scope, picks, comparePicks })
      contributeSave(shell, desk)
      provide(fileViewerKey, {
        draw: file => (
          <FileView
            {...file}
            host={host}
            desk={desk}
            offer={offer}
            asleep={sleepers.get()}
            {...limit}
          />
        ),
        compare: two => <FileCompare {...two} host={host} desk={desk} offer={offer} {...limit} />,
        drafts: desk.marks,
        front: desk.sights.front,
      })
      const letGo =
        typeof window === 'undefined' ? undefined : heldUntilKept(window, desk.isEveryonesKept)
      const stay = leaving?.(desk.everyonesKept)
      return () => {
        letGo?.()
        stay?.()
        stop()
      }
    },
  })
}
