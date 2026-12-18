import { mediaProtocol } from '@omne-harness/media-protocol'
import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import {
  needPoint,
  needProtocol,
  type KeyedPointSink,
  type PointSink,
  type RenderPointSink,
  serviceKey,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { useMemo, type ReactNode } from 'react'
import type { PrintDocument } from './model/preview-document.ts'
import type { PdfData } from './view/preview/pdf-pages.tsx'
import type { RunDocument } from './view/preview/previewers.ts'
import type { Drafts } from './model/attachment-tray.ts'
import { MEDIA_OBJECT, type PlacedReference, type Placing } from './model/files-intake.ts'
import { createPictureIntake, type PictureIntake } from './model/picture-intake.ts'
import type { Microphone } from './model/recorder.ts'
import type { ScreenSource } from './model/snapper.ts'
import type { MediaClient } from './model/upload.ts'
import type { SaveFile } from './model/retrieve.ts'
import { mediaParts } from './parts.ts'
import type { AssetPort } from './view/asset-body.ts'
import { AttachmentTrayView } from './view/attachment-tray.tsx'
import { CanvasFiles, CanvasObject, type CanvasFrame } from './view/canvas.tsx'
import { ConverterBlock } from './view/converter-block.tsx'
import { FileName, MEDIA_BLOCKS } from './view/media-block.tsx'
import { browserMicrophone } from './view/microphone.ts'

export { mediaParts } from './parts.ts'
export type { SaveFile, SaveSink } from './model/retrieve.ts'
export type { DraftOffer, Drafts } from './model/attachment-tray.ts'
export type { ScreenAnswer, ScreenSource } from './model/snapper.ts'
export type {
  Picture,
  PictureAttachment,
  PictureIntake,
  PicturesTaken,
} from './model/picture-intake.ts'

export const mediaPictureIntakeKey = serviceKey<PictureIntake>('media.picture-intake')

/** The message being written in a session, as the host of the composer names it. */
export type MediaDraftSubject = Readonly<{ session: string; draft: string }>
/** One block of a message that is not words, with the block as the history holds it. */
export type MediaBlockSubject = Readonly<{
  session: string
  message: string
  block: string
  content: unknown
  preview?: true
  delivered?: true
  openPreview?: () => void
  openWeb?: (url: string) => void
  /** Which representation the model read of this block in its latest request, when known. */
  read?: string
}>

export type MediaCanvasElementSubject = Readonly<{ reference: PlacedReference; frame: CanvasFrame }>
export type MediaCanvasIntakeSubject = Readonly<{
  files: readonly File[]
  place: (reference: PlacedReference, placing?: Placing) => void
  done: () => void
}>

export type MediaUiOptions = Readonly<{
  saveFile?: SaveFile
  previewMaxBytes?: number
  printDocument?: PrintDocument
  pdfData?: PdfData
  runDocument?: RunDocument
  composerAttachments?: PointSink<MediaDraftSubject>
  block?: RenderPointSink<MediaBlockSubject>
  fileName?: RenderPointSink<Pick<MediaBlockSubject, 'session' | 'message' | 'block' | 'content'>>
  /** Where recordings come from; the browser's microphone when not given. */
  microphone?: Microphone
  screen?: ScreenSource
  /** What takes the attachments of a draft, when the assembly names who provides it; the module works without. */
  drafts?: ServiceKey<Drafts>
  holding?: KeyedPointSink<Readonly<{ category: string; name: string }>>
  assets?: ServiceKey<AssetPort>
  canvasElement?: RenderPointSink<MediaCanvasElementSubject>
  canvasIntake?: RenderPointSink<MediaCanvasIntakeSubject>
  callMedia?: RenderPointSink<Readonly<{ content: unknown }>>
}>

const CONVERTER_CATEGORY = 'converter'
const CONVERTER_BLOCK_ID = 'media-converter'

const ITEM = 'media'
const FILES = 'files'

type ScopedProps = Readonly<{
  scope: string | undefined
  children: (tenant: TenantId) => ReactNode
}>

/** The tenant of the scope, the same value while the scope is the same: hosts draw an item often. */
function Scoped({ scope, children }: ScopedProps) {
  const tenant = useMemo(() => (scope === undefined ? undefined : readTenantText(scope)), [scope])
  return tenant === undefined ? null : children(tenant)
}

export function createMediaUiModule(options: MediaUiOptions = {}) {
  return defineUiModule({
    name: 'media-ui',
    needs: {
      media: needProtocol<MediaClient>(mediaProtocol),
      intake: needPoint(options.drafts, { optional: true }),
      assets: needPoint(options.assets, { optional: true }),
    },
    apply(shell, { media: client, intake, assets }, provide) {
      for (const part of mediaParts) part.declare(shell)
      const pictures = createPictureIntake({ client, newId: () => crypto.randomUUID() })
      provide(mediaPictureIntakeKey, pictures.intake)
      const drafts = () => intake.get() ?? null
      options.composerAttachments?.contribute(shell, {
        id: ITEM,
        order: 0,
        render: ({ scope, subject }) => (
          <Scoped scope={scope}>
            {tenant => (
              <AttachmentTrayView
                client={client}
                tenant={tenant}
                session={subject.session}
                draft={subject.draft}
                drafts={drafts}
                microphone={options.microphone ?? browserMicrophone}
                {...(options.screen === undefined ? {} : { screen: options.screen })}
              />
            )}
          </Scoped>
        ),
      })
      options.fileName?.put(shell, 'file', ({ scope, subject }) => (
        <Scoped scope={scope}>
          {tenant => <FileName client={client} tenant={tenant} content={subject.content} />}
        </Scoped>
      ))
      for (const [kind, Block] of Object.entries(MEDIA_BLOCKS))
        options.block?.put(shell, kind, ({ scope, subject }) => (
          <Scoped scope={scope}>
            {tenant => (
              <Block
                client={client}
                tenant={tenant}
                content={subject.content}
                modelRead={subject.read}
                preview={subject.preview}
                delivered={subject.delivered}
                runDocument={options.runDocument}
                openPreview={subject.openPreview}
                openWeb={subject.openWeb}
                printDocument={options.printDocument}
                pdfData={options.pdfData}
                saveFile={options.saveFile}
                previewMaxBytes={options.previewMaxBytes}
              />
            )}
          </Scoped>
        ))
      for (const [kind, Block] of Object.entries(MEDIA_BLOCKS))
        options.callMedia?.put(shell, kind, ({ scope, subject }) => (
          <Scoped scope={scope}>
            {tenant => <Block client={client} tenant={tenant} content={subject.content} />}
          </Scoped>
        ))
      options.canvasElement?.put(shell, MEDIA_OBJECT, ({ scope, subject }) => (
        <Scoped scope={scope}>
          {tenant => (
            <CanvasObject
              client={client}
              tenant={tenant}
              reference={subject.reference}
              frame={subject.frame}
            />
          )}
        </Scoped>
      ))
      options.canvasIntake?.put(shell, FILES, ({ scope, subject }) => (
        <Scoped scope={scope}>
          {tenant => (
            <CanvasFiles
              client={client}
              tenant={tenant}
              files={subject.files}
              place={subject.place}
              done={subject.done}
            />
          )}
        </Scoped>
      ))
      options.holding?.contribute(shell, CONVERTER_CATEGORY, {
        id: CONVERTER_BLOCK_ID,
        order: 0,
        render: ({ scope, subject }) => {
          const port = assets.get()
          return scope === undefined || port === undefined ? null : (
            <ConverterBlock
              port={port}
              tenant={scope}
              category={subject.category}
              name={subject.name}
            />
          )
        },
      })
      return pictures.close
    },
  })
}
