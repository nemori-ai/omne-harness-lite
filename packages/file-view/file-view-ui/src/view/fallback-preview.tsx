import { useContext } from 'react'
import { OriginalKeptContext } from './preview-tools.tsx'

export const KEEP = '，可以用「取回」保存原件。'

export function NoPreview() {
  const keeps = useContext(OriginalKeptContext)
  return <p role="status">{`这种格式不能预览${keeps ? KEEP : '。'}`}</p>
}
