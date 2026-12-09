import { LoadingIndicator } from '../patterns/loading-state.tsx'
import { useWords } from './words.ts'

export function WritingMark() {
  const words = useWords()
  return (
    <span className="omne-code-status" role="status">
      <LoadingIndicator size="sm" />
      <span className="sr-only">{words.codeWriting}</span>
    </span>
  )
}
