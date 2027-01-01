import type { LaidPage } from '@omne-harness/office-files'

/** What is asked of the layout program, by files in a folder that is made for it. */
export type LayoutJob = Readonly<{
  input: string
  output: string
  temporary: string
  fonts: string
  timeMs: number
  fileBytes: number
}> &
  (
    | Readonly<{ act: 'recalculate' }>
    | Readonly<{
        act: 'draw'
        pages?: readonly number[]
        sheet?: string
        range?: string
        dpi: number
        images: number
      }>
  )

export type Drawn = Readonly<{
  /** The file of the picture, in the folder of the output. */
  file: string
  page?: number
  sheet?: string
  range?: string
  width: number
  height: number
}>
export type LayoutAnswer =
  | Readonly<{
      done: Readonly<{
        laid: readonly LaidPage[]
        fonts: readonly string[]
        pictures: readonly Drawn[]
        pages: number
      }>
    }>
  | Readonly<{ code: string; said: string }>
