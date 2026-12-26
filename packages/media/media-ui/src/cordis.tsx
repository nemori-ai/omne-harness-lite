import { CONVERTER_CHOICES_FORMAT, mediaProtocol } from '@omne-harness/media-protocol'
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
import type { Drafts } from './model/attachment-tray.ts'
import {
  DELIVERED,
  deliveredOpener,
  type FilePlace,
  type MentionOpenSink,
} from './model/delivered-opener.ts'
import type { Pointing } from './model/dropped-files.ts'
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
import {
  ConverterChoices,
  type ConverterChoicesSubject,
  type ConverterList,
} from './view/converter-choices.tsx'
import { fileSources, type FileSources } from './view/file-sources.tsx'
import { MEDIA_BLOCKS } from './view/media-block.tsx'
import { browserMicrophone } from './view/microphone.ts'

export { mediaParts } from './parts.ts'
export type { SaveFile, SaveSink } from './model/retrieve.ts'
export type { DraftOffer, Drafts, FileCopy, FileHolder } from './model/attachment-tray.ts'
export type { ScreenAnswer, ScreenSource } from './model/snapper.ts'
export type { FileAsked, FileSources, SourcedFile } from './view/file-sources.tsx'
export type {
  Picture,
  PictureAttachment,
  PictureIntake,
  PicturesTaken,
} from './model/picture-intake.ts'

export const mediaPictureIntakeKey = serviceKey<PictureIntake>('media.picture-intake')
export const mediaFileSourcesKey = serviceKey<FileSources>('media.file-sources')

/** The message being written in a session, as the host of the composer names it. */
export type MediaDraftSubject = Readonly<{ session: string; draft: string }>
/** One block of a message that is not words, with the block as the history holds it. */
export type MediaBlockSubject = Readonly<{
  session: string
  message: string
  block: string
  content: unknown
  openPreview?: () => void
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
  composerAttachments?: PointSink<MediaDraftSubject>
  block?: RenderPointSink<MediaBlockSubject>
  /** Where recordings come from; the browser's microphone when not given. */
  microphone?: Microphone
  screen?: ScreenSource
  /** What takes the attachments of a draft, when the assembly names who provides it; the module works without. */
  drafts?: ServiceKey<Drafts>
  pointing?: ServiceKey<Pointing>
  pathOf?: (file: File) => string | null
  place?: ServiceKey<FilePlace>
  mentionOpen?: MentionOpenSink
  holding?: KeyedPointSink<Readonly<{ category: string; name: string }>>
  assets?: ServiceKey<AssetPort & ConverterList>
  canvasElement?: RenderPointSink<MediaCanvasElementSubject>
  canvasIntake?: RenderPointSink<MediaCanvasIntakeSubject>
  callMedia?: RenderPointSink<Readonly<{ content: unknown }>>
  settingControl?: RenderPointSink<ConverterChoicesSubject>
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
      pointing: needPoint(options.pointing, { optional: true }),
      place: needPoint(options.place, { optional: true }),
    },
    apply(shell, { media: client, intake, assets, pointing, place }, provide) {
      for (const part of mediaParts) part.declare(shell)
      const pictures = createPictureIntake({ client, newId: () => crypto.randomUUID() })
      provide(mediaPictureIntakeKey, pictures.intake)
      const { saveFile, previewMaxBytes } = options
      const sources = fileSources({ client, saveFile, previewMaxBytes })
      provide(mediaFileSourcesKey, sources)
      options.mentionOpen?.put(shell, DELIVERED, deliveredOpener(client, sources, place.get))
      const drafts = () => intake.get() ?? null
      const points = () => pointing.get() ?? null
      options.composerAttachments?.contribute(shell, {
        id: ITEM,
        order: 0,
        render: ({ scope, subject }) => (
          <Scoped scope={scope}>
            {tenant => (
              <AttachmentTrayView
                client={client}
                tenant={tenant}
                scope={scope ?? ''}
                session={subject.session}
                draft={subject.draft}
                drafts={drafts}
                pointing={points}
                pathOf={options.pathOf}
                microphone={options.microphone ?? browserMicrophone}
                {...(options.screen === undefined ? {} : { screen: options.screen })}
              />
            )}
          </Scoped>
        ),
      })
      for (const [kind, Block] of Object.entries(MEDIA_BLOCKS))
        options.block?.put(shell, kind, ({ scope, subject }) => (
          <Scoped scope={scope}>
            {tenant => (
              <Block
                client={client}
                tenant={tenant}
                content={subject.content}
                modelRead={subject.read}
                openPreview={subject.openPreview}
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
      options.settingControl?.put(
        shell,
        CONVERTER_CHOICES_FORMAT,
        ({ scope, subject, generic }) => {
          const port = assets.get()
          return scope === undefined || port === undefined ? (
            generic()
          ) : (
            <ConverterChoices
              port={port}
              tenant={scope}
              category={CONVERTER_CATEGORY}
              subject={subject}
            />
          )
        },
      )
      return pictures.close
    },
  })
}
