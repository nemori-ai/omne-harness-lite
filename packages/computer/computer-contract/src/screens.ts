/** One screen, told as every backend of a screen tells it: physical pixels, and its place in logical points. */
export type DesktopScreen = Readonly<{
  id: string
  name: string
  primary: boolean
  pixels: Readonly<{ width: number; height: number }>
  scale: number
  origin: Readonly<{ x: number; y: number }>
}>
/** A part of a screen, in its physical pixels. */
export type ScreenPart = Readonly<{ x: number; y: number; width: number; height: number }>
/** A screen without the windows that must not be in a picture, and how many of them there were in that part. */
export type ScreenPicture = Readonly<{
  png: Uint8Array
  width: number
  height: number
  leftOut: number
}>
