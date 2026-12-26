import { useContext } from 'react'
import { OriginalKeptContext } from './preview-tools.tsx'

export const KEEP = '，可以用「取回」保存原件。'

/** Ends a sentence on what cannot be done here with what can, where the file comes with it. */
export const useKeepWords = (): string => (useContext(OriginalKeptContext) ? KEEP : '。')
