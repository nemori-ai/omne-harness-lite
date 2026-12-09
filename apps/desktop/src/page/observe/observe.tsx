import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button } from '@omne-harness/ui-kit'
import './observe.css'

type Window = Readonly<{ id: string; app: string; title: string }>
type Look = 'watching' | 'paused'

const HOST = '/device/observe/host'
const search = new URLSearchParams(window.location.search)
const ticket = search.get('ticket') ?? ''
const why = search.get('why') ?? ''
const mode = search.get('mode') ?? 'mark'

const post = (what: string, body?: unknown) =>
  fetch(`${HOST}/${what}?ticket=${encodeURIComponent(ticket)}`, {
    method: 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => undefined)

/** What the main process tells these pages: which look the mark wears now. */
function useLook(): Look {
  const [look, keep] = useState<Look>('watching')
  useEffect(() => {
    Object.defineProperty(window, 'omneObserve', {
      value: (next: string) => keep(next === 'paused' ? 'paused' : 'watching'),
      configurable: true,
    })
  }, [])
  return look
}

function Picker() {
  const [windows, keep] = useState<readonly Window[] | undefined>(undefined)
  useEffect(() => {
    void fetch(`${HOST}/targets?ticket=${encodeURIComponent(ticket)}`)
      .then(answer => answer.json() as Promise<{ windows: readonly Window[] }>)
      .then(answer => keep(answer.windows))
      .catch(() => keep([]))
  }, [])
  return (
    <main className="flex h-full flex-col gap-3 bg-surface-page p-4 text-ink-primary">
      <div>
        <h1 className="text-base font-semibold">让它看哪里</h1>
        <p className="text-sm text-ink-muted">{why === '' ? '一份插件想看你的屏幕。' : why}</p>
      </div>
      <ul className="flex flex-1 flex-col gap-1 overflow-auto">
        <li>
          <Button
            variant="ghost"
            size="large"
            className="h-auto w-full flex-col items-start gap-0.5 py-2 text-start"
            onClick={() => void post('choose', { front: true })}
          >
            <span className="font-semibold">最前面的窗口</span>
            <span className="text-xs font-normal text-ink-muted">你切到哪个窗口，它就看哪个</span>
          </Button>
        </li>
        {(windows ?? []).map(each => (
          <li key={each.id}>
            <Button
              variant="ghost"
              size="large"
              className="h-auto w-full flex-col items-start gap-0.5 py-2 text-start"
              onClick={() => void post('choose', each)}
            >
              <span className="font-semibold">{each.app}</span>
              <span className="text-xs font-normal text-ink-muted">
                {each.title === '' ? '（没有标题）' : each.title}
              </span>
            </Button>
          </li>
        ))}
      </ul>
      {windows !== undefined && windows.length === 0 && (
        <p className="text-sm text-ink-muted">没有可以给它看的窗口。</p>
      )}
      <footer className="flex justify-end">
        <Button variant="outline" onClick={() => void post('cancel')}>
          不给它看
        </Button>
      </footer>
    </main>
  )
}

/** The frame drawn around the target: solid while it is watched, dashed while it is paused. */
function Mark() {
  const look = useLook()
  return (
    <div
      className={`pointer-events-none fixed inset-0 rounded-card border-4 ${
        look === 'paused' ? 'border-ink-muted border-dashed' : 'border-accent'
      }`}
    />
  )
}

function Keys() {
  const look = useLook()
  return (
    <div
      className={`flex h-full items-center gap-2 rounded-pill px-2.5 text-accent-ink ${
        look === 'paused' ? 'bg-ink-muted' : 'bg-accent'
      }`}
    >
      <span className="flex-1 text-xs whitespace-nowrap">
        {look === 'watching' ? '它正看着这里' : '先不看了'}
      </span>
      {look === 'watching' ? (
        <Button variant="ghost" size="compact" onClick={() => void post('pause')}>
          先别看
        </Button>
      ) : (
        <Button variant="ghost" size="compact" onClick={() => void post('resume')}>
          接着看
        </Button>
      )}
      <Button variant="ghost" size="compact" onClick={() => void post('take-back')}>
        不看了
      </Button>
    </div>
  )
}

const root = document.getElementById('root')
if (root !== null)
  createRoot(root).render(mode === 'pick' ? <Picker /> : mode === 'keys' ? <Keys /> : <Mark />)
