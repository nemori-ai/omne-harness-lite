import { createContext, useContext } from 'react'

export type Stream = Readonly<{ streaming: boolean; length: number }>

export const StreamContext = createContext<Stream>({ streaming: false, length: 0 })

export const CodeWholeContext = createContext(false)

export function useStream(): Stream {
  return useContext(StreamContext)
}

const TRAILING = 2

export function stillWriting(stream: Stream, end: number | undefined): boolean {
  return stream.streaming && end !== undefined && end + TRAILING >= stream.length
}
