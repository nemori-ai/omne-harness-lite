import { useEffect, useRef, type JSX } from 'react'
import { driveIsolated, type IsolatedFrame, type IsolatedHeard } from './frame.ts'
import type { AppLook } from './look.ts'

export type IsolatedPageProps = Readonly<{
  html: string
  whole?: boolean
  css?: string
  modules?: readonly string[]
  label: string
  most?: number
  onMessage?: IsolatedHeard['message']
  onFault?: IsolatedHeard['fault']
}>

const MOST = 2_400

export const SAYS_ISOLATED_PAGE = [
  'function IsolatedPage({ html, whole = true, css, modules, label, most = 2400, onMessage, onFault }): ReactElement',
  'Draws HTML that an agent or another party wrote. It has no cookies, no login and no way to the page around it.',
  'html may grow between two drawings: only the new text is parsed. Its scripts run once whole is true.',
  'css goes after the tokens of the interface (--omne-*); modules are module scripts that run before those of html.',
  'most is the greatest height in pixels; below it the frame is as tall as what it holds.',
  'A script inside calls omne.send(value): onMessage(value, { byPerson }) gets a copy, byPerson true only just after a person acted inside.',
  'onFault(text) gets each error of the scripts inside.',
].join('\n')
const NONE: readonly string[] = []

/** HTML that is not the application's own, drawn where it cannot reach the application. */
export const isolatedPage = (look: AppLook) =>
  function IsolatedPage(props: IsolatedPageProps): JSX.Element {
    const { html, whole = true, css = '', modules = NONE, label, most = MOST } = props
    const element = useRef<HTMLIFrameElement>(null)
    const driven = useRef<IsolatedFrame | null>(null)
    const heard = useRef(props)
    useEffect(() => {
      heard.current = props
    })
    useEffect(() => {
      const made = driveIsolated(element.current!, {
        most,
        look,
        heard: {
          message: (value, from) => heard.current.onMessage?.(value, from),
          fault: text => heard.current.onFault?.(text),
        },
      })
      driven.current = made
      return () => made.close()
    }, [most])
    useEffect(
      () => driven.current!.show({ html, whole, css, modules }),
      [html, whole, css, modules, most],
    )
    return (
      <iframe
        ref={element}
        title={label}
        loading="lazy"
        style={{ display: 'block', width: '100%', border: 0, background: 'transparent' }}
      />
    )
  }
