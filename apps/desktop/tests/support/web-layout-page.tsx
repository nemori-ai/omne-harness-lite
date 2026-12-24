import { createRoot } from 'react-dom/client'
import { useContext, useEffect } from 'react'
import {
  PreviewBoundary,
  PreviewContext,
} from '../../../../packages/session/session-ui/src/view/preview.tsx'
import { DesktopWebPreview } from '../../src/page/web-preview.tsx'
import '@omne-harness/ui-kit/styles.css'
import '../../../../packages/session/session-ui/src/view/session-ui.css'

function Open() {
  const preview = useContext(PreviewContext)
  useEffect(() => {
    preview?.openWeb(new URLSearchParams(location.search).get('url')!)
  }, [])
  return null
}
createRoot(document.getElementById('root')!).render(
  <PreviewBoundary
    scope="tenant"
    session="layout"
    entries={[]}
    openedThrough="0"
    readThrough="0"
    renderFile={() => null}
    webPreview={props => <DesktopWebPreview {...props} />}
  >
    {entry => (
      <section
        className="omne-session-side"
        data-presentation="docked"
        data-open="true"
        style={{ height: 500, width: 700 }}
      >
        <div className="omne-session-side-sheet">
          <div className="omne-session-side-bar">网页预览</div>
          <div className="omne-session-side-body">
            <div data-side-pane="session.preview" data-fills>
              {entry?.node}
              <Open />
            </div>
          </div>
        </div>
      </section>
    )}
  </PreviewBoundary>,
)
