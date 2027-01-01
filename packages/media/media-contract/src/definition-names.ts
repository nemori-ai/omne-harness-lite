import { officeKindOf } from './office.ts'
import { modalityOf } from './sniff.ts'

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const MODALITIES: ReadonlySet<string> = new Set(['image', 'voice', 'video', 'file'])

/** A converter definition is named by a modality, or by a media type written as an asset name. */
export function isDefinitionName(name: string): boolean {
  if (MODALITIES.has(name)) return true
  return name.length <= 64 && name.includes('-') && NAME.test(name)
}

/** The names to evaluate for a medium, the type's own before its modality's. */
export function definitionNamesOf(mediaType: string): readonly string[] {
  const type = mediaType.toLowerCase()
  const office = officeKindOf(type)
  const named = office === undefined ? type.replace(/[/+.]/gu, '-') : `office-${office}`
  const modality = modalityOf(type)
  return isDefinitionName(named) && !MODALITIES.has(named) ? [named, modality] : [modality]
}

/** The format of the value of the setting that names a converter for each kind of medium: a client picks the control by it. */
export const CONVERTER_CHOICES_FORMAT = 'media.converter-choices'

/** The fact of a converter's summary that says which kind of medium it converts: a client lists converters by it. */
export const CONVERTER_KIND_FACT = '媒体种类'
