import { expectTypeOf, it } from 'vitest'
import type {
  ContentCheckedChanges,
  FileContentConflict,
  FileIdentity,
  FileInformation,
  FileSetAsideFull,
  FileSystemFacility,
  FileUnsettled,
  FileWriteResult,
  FacilityResult,
} from '@omne-harness/execution-environment-contract'

it('adds an optional write effect only to the write result', () => {
  expectTypeOf<Awaited<ReturnType<FileSystemFacility<unknown>['write']>>>().toEqualTypeOf<
    FacilityResult<FileWriteResult> | FileContentConflict | FileSetAsideFull | FileUnsettled
  >()
  expectTypeOf<FileWriteResult['writeEffect']>().toEqualTypeOf<
    'created' | 'in-place' | 'replaced' | undefined
  >()
  expectTypeOf<FileIdentity>().toExtend<FileWriteResult>()
  expectTypeOf<Awaited<ReturnType<FileSystemFacility<unknown>['stat']>>>().toEqualTypeOf<
    FacilityResult<FileInformation & { readonly contentChecked?: ContentCheckedChanges }>
  >()
  expectTypeOf<'writeEffect'>().not.toExtend<keyof FileInformation>()
})
