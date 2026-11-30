/** The routes between the widget host page and the main process; only a request with the token is answered. */
export const DESK_ROUTE = '/device/desk'
export const DESK_TOKEN_HEADER = 'x-omne-desk'

export type Opened = Readonly<{
  key: string
  title: string
  width: number
  height: number
  edge: 'left' | 'right'
}>
export type TrayRow = Readonly<{ key: string; title: string; open: boolean }>

/** A line the main process writes on the lease of the host page. */
export type DeskLine =
  | Readonly<{ kind: 'started'; closed: readonly string[] }>
  | Readonly<{ kind: 'toggle'; key: string }>
  | Readonly<{ kind: 'closed'; key: string }>
  | Readonly<{ kind: 'pressed'; action: string }>
  | Readonly<{ kind: 'refused'; chord: string }>

export type DeskClient = Readonly<{
  open(widget: Opened): Promise<boolean>
  close(key: string, by: 'person' | 'gone'): Promise<boolean>
  grip(key: string, phase: 'grip' | 'drop'): Promise<boolean>
  summon(): Promise<boolean>
  tray(title: string, rows: readonly TrayRow[]): Promise<boolean>
  keys(bindings: readonly Readonly<{ action: string; chord: string }>[]): Promise<boolean>
  lease(owner: string, onLine: (line: DeskLine) => void): () => void
}>

/** The token the main process gave this page in the fragment of its address. */
export const tokenOf = (hash: string): string => decodeURIComponent(hash.replace(/^#/u, ''))

export function deskClient(token: string, fetcher: typeof fetch = fetch): DeskClient {
  const post = async (path: string, body: object): Promise<boolean> => {
    try {
      const answer = await fetcher(`${DESK_ROUTE}/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [DESK_TOKEN_HEADER]: token },
        body: JSON.stringify(body),
      })
      return answer.ok
    } catch {
      return false
    }
  }
  return {
    open: widget => post('open', widget),
    close: (key, by) => post('close', { key, by }),
    grip: (key, phase) => post('grip', { key, phase }),
    summon: () => post('summon', {}),
    tray: (title, rows) => post('tray', { title, rows }),
    keys: bindings => post('keys', { bindings }),
    lease(owner, onLine) {
      const stop = new AbortController()
      void (async () => {
        const answer = await fetcher(`${DESK_ROUTE}/lease`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', [DESK_TOKEN_HEADER]: token },
          body: JSON.stringify({ owner }),
          signal: stop.signal,
        })
        const reader = answer.body?.pipeThrough(new TextDecoderStream()).getReader()
        let held = ''
        for (;;) {
          const read = await reader?.read()
          if (read === undefined || read.done) return
          held += read.value
          const lines = held.split('\n')
          held = lines.pop() ?? ''
          for (const line of lines) if (line.trim() !== '') onLine(JSON.parse(line) as DeskLine)
        }
      })().catch(() => undefined)
      return () => stop.abort()
    },
  }
}
