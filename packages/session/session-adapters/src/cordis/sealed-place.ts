import type { DrbPlace, FilesReach, WorkingDirectory } from '../working-directory-schema.ts'

type Kept = Pick<FilesReach, 'except'>

/** Only what is taken out of reading still matters: a sealed place writes nowhere. */
const unread = ({ except }: Kept): Kept =>
  except?.read === undefined ? {} : { except: { read: except.read } }

const readingOnly = (read: string | readonly string[], files: FilesReach): FilesReach => ({
  read,
  write: [],
  ...unread(files),
})

const sealedPlace = (place: DrbPlace): DrbPlace =>
  place.state === 'usable'
    ? { ...place, writable: false, files: readingOnly(place.directory, place.files) }
    : { ...place, writable: false }

/** The place of a session that speaks for its tenant to people who are not: it reads what is attached now and nothing else, and writes nowhere, whatever the tenant lets files outside a workspace do. */
export function sealedDirectory(value: WorkingDirectory): WorkingDirectory {
  switch (value.state) {
    case 'unusable':
      return { ...value, sealed: true }
    case 'default':
      return { ...value, files: readingOnly([], value.files), sealed: true }
    case 'attached':
      return { ...value, files: readingOnly(value.directory, value.files), sealed: true }
    case 'drb': {
      const places = value.places.map(sealedPlace)
      const read = places.flatMap(place => (place.state === 'usable' ? [place.directory] : []))
      return { ...value, places, files: readingOnly(read, value.files), sealed: true }
    }
  }
}
