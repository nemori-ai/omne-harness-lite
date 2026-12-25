import type { FileSource } from '@omne-harness/file-view-contract'
import { readTenantText } from '@omne-harness/public-contract'
import { useSyncExternalStore, type ReactNode } from 'react'
import { nameIn, referenceOf } from '../model/block-content.ts'
import { mediaFileSource } from '../model/file-source.ts'
import type { MediaClient } from '../model/upload.ts'
import { Retrieve, type RetrieveProps } from './retrieve.tsx'

/** A file block of a message somebody asks to see. */
export type FileAsked = Readonly<{
  tenant: string
  /** The block as the history holds it. */
  content: unknown
  /** Whether the agent delivered it in this conversation; otherwise a person attached it. */
  delivered: boolean
}> &
  Required<Pick<FileSource, 'openBeside'>>

/** The source of a file, and what can be done with it wherever it is shown. */
export type SourcedFile = Readonly<{ source: FileSource; actions: ReactNode }>

/** Makes the source of a file block; null when the block names no file. */
export type FileSources = Readonly<{ of: (asked: FileAsked) => SourcedFile | null }>

function RetrieveSource({
  source,
  ...rest
}: Omit<RetrieveProps, 'name'> & { readonly source: FileSource }) {
  const { name } = useSyncExternalStore(source.watch, source.facts)
  return <Retrieve {...rest} name={name} />
}

export function fileSources({
  client,
  ...keeping
}: Readonly<{ client: MediaClient }> &
  Pick<RetrieveProps, 'saveFile' | 'previewMaxBytes'>): FileSources {
  return {
    of: ({ tenant: text, content, delivered, openBeside }) => {
      const tenant = readTenantText(text)
      const ref = referenceOf(content)
      if (tenant === undefined || ref === null) return null
      const name = nameIn(content)
      const source = mediaFileSource({ client, tenant, ref, name, delivered, openBeside })
      return {
        source,
        actions: (
          <RetrieveSource
            source={source}
            client={client}
            tenant={tenant}
            medium={ref}
            {...keeping}
          />
        ),
      }
    },
  }
}
