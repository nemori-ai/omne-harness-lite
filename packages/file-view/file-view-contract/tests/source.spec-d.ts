import { expectTypeOf, it } from 'vitest'
import type {
  FileSource,
  SourceAccess,
  SourceFacts,
  SourceNews,
} from '@omne-harness/file-view-contract'

it('a source that cannot keep the file has no way to keep it, and has to say why', () => {
  expectTypeOf<Extract<SourceAccess, { kind: 'read-only' }>>().toEqualTypeOf<
    Readonly<{ kind: 'read-only'; reason: string }>
  >()
  // @ts-expect-error read-only without a reason
  const silent: SourceAccess = { kind: 'read-only' }
  // @ts-expect-error a file cannot be kept through a source that is read-only
  const keeps: SourceAccess = { kind: 'read-only', reason: '附件', save: () => undefined }
  expectTypeOf([silent, keeps]).toExtend<unknown[]>()
})

it('a view can wait on a source as it is: listening needs nothing of the news, and the facts are read at once', () => {
  expectTypeOf<FileSource['watch']>().toBeCallableWith(() => undefined)
  expectTypeOf<ReturnType<FileSource['facts']>>().toEqualTypeOf<SourceFacts>()
})

it('a file that moved names the source it is now', () => {
  expectTypeOf<Extract<SourceNews, { kind: 'moved' }>['to']>().toEqualTypeOf<FileSource>()
})
