import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { app, BrowserWindow, ipcMain, protocol, webContents } from 'electron'
import { installPreviewHost } from '../../src/main/preview-host.ts'
import { VISUAL_IPC } from '../../src/shared/desktop-bridge.ts'

async function run() {
  const directory = process.env.OMNE_LAYOUT_DIRECTORY!
  app.setPath('userData', join(directory, 'profile'))
  protocol.registerSchemesAsPrivileged([
    { scheme: 'omne-app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ])
  await app.whenReady()
  const server = createServer((_req, res) => {
    res.setHeader('X-Frame-Options', 'DENY')
    res.end('<!doctype html><body style="background:#73a541"><h1>Actual native page</h1></body>')
  }).listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address()
  assert(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  protocol.handle('omne-app', async request => {
    const path = new URL(request.url).pathname
    if (/^\/[\w.-]+\.(js|css|woff2)$/.test(path))
      return new Response(await readFile(join(directory, 'page', path.slice(1))), {
        headers: {
          'content-type': path.endsWith('.css')
            ? 'text/css'
            : path.endsWith('.js')
              ? 'text/javascript'
              : 'font/woff2',
        },
      })
    return new Response(
      '<!doctype html><link rel="stylesheet" href="/probe.css"><div id="root"></div><script type="module" src="/probe.js"></script>',
      { headers: { 'content-type': 'text/html' } },
    )
  })
  const main = new BrowserWindow({
    width: 900,
    height: 650,
    show: true,
    webPreferences: {
      preload: join(directory, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  main.webContents.on('console-message', details => console.log(details.message))
  main.webContents.on('preload-error', (_event, _path, error) => console.error(error))
  // The preload reads the visual mirror with a synchronous message as the document starts. With nobody answering,
  // the page stands still until that message times out, and the window has lost its focus by then.
  ipcMain.on(VISUAL_IPC.read, event => {
    event.returnValue = null
  })
  const dispose = installPreviewHost(ipcMain, () => main)
  const wait = async (check: () => Promise<boolean>) => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error(
      'layout condition timed out: ' +
        (await main.webContents.executeJavaScript('document.body.innerHTML.slice(0,1000)')),
    )
  }
  try {
    await main.loadURL(`omne-app://app/?url=${encodeURIComponent(url)}`)
    main.focus()
    await wait(async () => main.contentView.children.length === 1)
    const native = () => main.contentView.children[0]!
    await wait(async () => native().getBounds().height > 300)
    assert(native().getBounds().width > 400)
    await wait(async () =>
      webContents
        .getAllWebContents()
        .some(item => item.id !== main.webContents.id && item.getURL().startsWith(url)),
    )
    const loaded = webContents
      .getAllWebContents()
      .find(item => item.id !== main.webContents.id && item.getURL().startsWith(url))!
    assert(loaded, 'the native page reached the loopback URL')
    await wait(async () =>
      loaded.executeJavaScript(
        'document.querySelector("h1")?.textContent === "Actual native page"',
      ),
    )
    const wide = await main.webContents.executeJavaScript(
      'document.querySelector(".desktop-web-preview-viewport").getBoundingClientRect().toJSON()',
    )
    assert(wide.height > 300)
    await main.webContents.executeJavaScript(
      `document.querySelector('.omne-session-side').classList.add('omne-ink-bubble');document.querySelector('.omne-session-side').dataset.presentation='bubble';document.querySelector('.omne-session-side').style.width='480px'`,
    )
    await wait(async () => native().getBounds().width < 500 && native().getVisible())
    assert(native().getBounds().height > 250)
    await main.webContents.executeJavaScript(
      `let overlay=document.createElement('div');overlay.id='overlay';overlay.setAttribute('role','dialog');overlay.style='position:fixed;inset:0;background:white';document.body.append(overlay)`,
    )
    await wait(async () => !native().getVisible())
    await main.webContents.executeJavaScript(`document.getElementById('overlay').style.opacity='0'`)
    await wait(async () => native().getVisible())
    await main.webContents.executeJavaScript(
      `document.getElementById('overlay').style='position:fixed;left:2000px;top:0;width:200px;height:200px'`,
    )
    await wait(async () => native().getVisible())
    await main.webContents.executeJavaScript(`document.getElementById('overlay').remove()`)
    await (await main.capturePage()).toPNG()
    console.log(
      JSON.stringify({
        nativeMounted: true,
        wideHeight: wide.height,
        narrowHeight: native().getBounds().height,
        containingBubbleVisible: true,
        opaqueOverlayHides: true,
        transparentAndOffscreenDoNotHide: true,
      }),
    )
  } finally {
    dispose()
    ipcMain.removeAllListeners(VISUAL_IPC.read)
    main.destroy()
    server.close()
    app.quit()
  }
}
void run().catch(error => {
  console.error(error)
  app.exit(1)
})
