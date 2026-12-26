import { savedLoginProof, savedTenant } from '../r9/support.ts'
import type { ReleaseTree } from './release-tree.ts'

export type Frame = Readonly<Record<string, any> & { kind: string }>

/** One observation of a protocol, opened as the login of the tree: its type, and its frames until `enough` of them. */
export const observed =
  (protocol: string, revision?: number) =>
  async (
    { port, home }: Pick<ReleaseTree, 'port' | 'home'>,
    observation: string,
    open: Record<string, unknown>,
    enough: (frames: readonly Frame[]) => boolean,
  ): Promise<Readonly<{ type: string | null; frames: readonly Frame[] }>> => {
    const controller = new AbortController()
    const response = await fetch(
      `http://127.0.0.1:${String(port)}/api/${protocol}/${observation}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${savedLoginProof(home)}`,
          'omne-message-id': `m-${observation}`,
          ...(revision !== undefined && { 'omne-contract-revision': String(revision) }),
        },
        body: JSON.stringify({ tenant: savedTenant(home), ...open }),
        signal: controller.signal,
      },
    )
    const frames: Frame[] = []
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
    let text = ''
    try {
      while (!enough(frames)) {
        const chunk = await reader?.read()
        if (chunk === undefined || chunk.done) break
        const blocks = (text + chunk.value).split('\n\n')
        text = blocks.pop() ?? ''
        for (const block of blocks) {
          if (!block.startsWith('data: ')) continue
          const event = JSON.parse(block.slice('data: '.length)) as { kind: string; frame?: Frame }
          if (event.kind === 'frame' && event.frame !== undefined) frames.push(event.frame)
        }
      }
      return { type: response.headers.get('content-type'), frames }
    } finally {
      controller.abort()
    }
  }
