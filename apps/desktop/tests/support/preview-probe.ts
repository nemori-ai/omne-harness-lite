import { app, BrowserWindow, WebContentsView, dialog, ipcMain, protocol } from 'electron'
import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { installPreviewHost } from '../../src/main/preview-host.ts'

async function run() {
  const directory = process.env.OMNE_PREVIEW_PROBE_DIR!
  app.setPath('userData', join(directory, 'user-data'))
  protocol.registerSchemesAsPrivileged([
    { scheme: 'omne-app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
    {
      scheme: 'omne-document',
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
  ])
  await app.whenReady()
  protocol.handle(
    'omne-app',
    () => new Response('<!doctype html><title>Preview probe</title><body>Trusted shell</body>'),
  )
  let requests = 0
  const server = createServer((request, response) => {
    requests++
    if (request.url === '/download') {
      response.writeHead(200, {
        'Content-Type': 'text/plain',
        'Content-Disposition': 'attachment; filename=preview.txt',
      })
      response.end('download proof')
      return
    }
    response.writeHead(200, {
      'Content-Type': 'text/html',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
    })
    response.end(
      `<title>${request.url === '/two' ? 'Second' : 'First'}</title><a href="/two">Next</a>`,
    )
  }).listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address()
  assert(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const main = new BrowserWindow({
    width: 800,
    height: 600,
    show: true,
    webPreferences: {
      preload: process.env.OMNE_PREVIEW_PROBE_PRELOAD!,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  ipcMain.on('omne:visual:read', event => {
    event.returnValue = { record: null, pending: false }
  })
  const dispose = installPreviewHost(ipcMain, () => main)
  await main.loadURL('omne-app://app/')
  const command = (value: unknown) =>
    main.webContents.executeJavaScript(`window.omneDesktop.webPreview(${JSON.stringify(value)})`)
  const view = () =>
    main.contentView.children.find(
      child => child instanceof WebContentsView && child.webContents !== main.webContents,
    ) as WebContentsView
  async function until(test: () => boolean | Promise<boolean>): Promise<void> {
    for (let i = 0; i < 100; i++) {
      if (await test()) return
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error('probe timed out')
  }
  try {
    const bounds = { x: 400, y: 100, width: 300, height: 400 }
    await command({ action: 'open', id: 'one', scope: 'tenant/session-1', url: origin, bounds })
    await until(() => view().webContents.getTitle() === 'First' && !view().webContents.isLoading())
    const first = view()
    const firstContents = first.webContents
    assert.equal(
      await first.webContents.executeJavaScript('typeof window.omneDesktop'),
      'undefined',
    )
    assert.equal(await first.webContents.executeJavaScript('typeof require'), 'undefined')
    assert.equal(await first.webContents.executeJavaScript('typeof process'), 'undefined')
    await first.webContents.executeJavaScript(
      "localStorage.setItem('scopeProbe','secret'); document.querySelector('a').click()",
      true,
    )
    await until(() => first.webContents.getTitle() === 'Second' && !first.webContents.isLoading())
    assert.equal((await command({ action: 'read', id: 'one' })).canGoBack, true)
    await command({ action: 'navigate', id: 'one', url: origin + '/address-check' })
    await until(
      () => first.webContents.getURL().endsWith('/address-check') && !first.webContents.isLoading(),
    )
    await command({ action: 'back', id: 'one' })
    await until(() => first.webContents.getTitle() === 'Second' && !first.webContents.isLoading())
    await command({ action: 'back', id: 'one' })
    await until(() => first.webContents.getTitle() === 'First')
    await command({ action: 'forward', id: 'one' })
    await until(() => first.webContents.getTitle() === 'Second' && !first.webContents.isLoading())
    await command({
      action: 'layout',
      id: 'one',
      bounds: { x: 20, y: 30, width: 180, height: 140 },
      visible: false,
    })
    assert.equal(first.getVisible(), false)
    assert.deepEqual(first.getBounds(), { x: 20, y: 30, width: 180, height: 140 })
    await command({ action: 'open', id: 'two', scope: 'tenant/session-2', url: origin, bounds })
    await until(() => view().webContents.getTitle() === 'First' && !view().webContents.isLoading())
    await until(() => firstContents.isDestroyed())
    assert.equal(firstContents.isDestroyed(), true)
    assert.equal(
      await view().webContents.executeJavaScript("localStorage.getItem('scopeProbe')"),
      null,
    )
    await command({ action: 'close', id: 'one' })
    assert(view())
    assert.equal(
      (await command({ action: 'open', id: 'bad', scope: 'x', url: 'file:///etc/passwd', bounds }))
        .kind,
      'unavailable',
    )
    const html = `<title>Ran</title><script>document.title = 'Ran ' + (1 + 1)</script>`
    await command({ action: 'run', id: 'doc', scope: 'file-1', html, bounds })
    await until(() => view().webContents.getTitle() === 'Ran 2')
    const ran = view().webContents
    assert.equal(ran.getURL(), 'omne-document://document/')
    assert.equal(await ran.executeJavaScript('typeof window.omneDesktop'), 'undefined')
    assert.equal(await ran.executeJavaScript('typeof require'), 'undefined')
    assert.equal(
      await ran.executeJavaScript(`fetch('${origin}/x', { mode: 'no-cors' }).then(() => 'went')`),
      'went',
    )
    assert.equal(
      await ran.executeJavaScript(
        "fetch('omne-document://document/other').then(answer => answer.status)",
      ),
      404,
    )
    assert.equal(
      await ran.executeJavaScript("fetch('omne-app://app/').then(() => 'went', () => 'refused')"),
      'refused',
    )
    assert.equal(
      (await command({ action: 'run', id: 'big', scope: 'x', html: 'a'.repeat(9_000_000), bounds }))
        .kind,
      'unavailable',
    )
    await command({ action: 'open', id: 'three', scope: 'tenant/session-1', url: origin, bounds })
    await until(() => !view().webContents.isLoading())
    assert.equal(
      await view().webContents.executeJavaScript("localStorage.getItem('scopeProbe')"),
      'secret',
    )
    const popupCount = BrowserWindow.getAllWindows().length
    await view().webContents.executeJavaScript(`window.open('${origin}/two'); null`, true)
    await until(() => BrowserWindow.getAllWindows().length === popupCount + 1)
    const popup = BrowserWindow.getAllWindows().find(window => window !== main)!
    await until(() => !popup.webContents.isLoading())
    assert.equal(
      await popup.webContents.executeJavaScript('typeof window.omneDesktop'),
      'undefined',
    )
    assert.equal(popup.webContents.session, view().webContents.session)
    await until(() => !main.isFocused())
    assert.equal(view().getVisible(), true)
    popup.destroy()
    main.focus()
    await until(() => main.isFocused())
    assert.equal(view().getVisible(), true)
    const downloaded = new Promise<void>((resolve, reject) => {
      view().webContents.session.once('will-download', (_event, item) => {
        item.setSavePath(join(directory, 'preview.txt'))
        item.once('done', (_done, state) =>
          state === 'completed' ? resolve() : reject(new Error(state)),
        )
      })
    })
    await view().webContents.executeJavaScript(
      `const link=document.createElement('a');link.href='${origin}/download';link.download='preview.txt';document.body.append(link);link.click();null`,
      true,
    )
    await downloaded
    assert.equal(await readFile(join(directory, 'preview.txt'), 'utf8'), 'download proof')
    let cancelled = true
    dialog.showSaveDialog = async () =>
      cancelled
        ? { canceled: true, filePath: '' }
        : { canceled: false, filePath: join(directory, 'report.pdf') }
    const print = () =>
      main.webContents.executeJavaScript(
        `window.omneDesktop.printPreview(${JSON.stringify({ html: `<h1>Report</h1><p>20 minutes</p><img src="${origin}/private"><script>fetch('${origin}/script')</script>`, displayName: '../report' })})`,
      )
    assert.equal((await print()).kind, 'cancelled')
    cancelled = false
    const before = requests
    assert.equal((await print()).kind, 'saved')
    assert.equal(requests, before)
    const pdf = await readFile(join(directory, 'report.pdf'))
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF')
    if (process.env.OMNE_ATLAS_URL) {
      main.setSize(1280, 960)
      const atlasUrl = process.env.OMNE_ATLAS_URL
      await command({
        action: 'open',
        id: 'atlas',
        scope: 'atlas-session',
        url: atlasUrl,
        bounds: { x: 0, y: 80, width: 1260, height: 800 },
      })
      await until(() => view().webContents.getURL() === atlasUrl && !view().webContents.isLoading())
      const atlas = view().webContents
      const index = await atlas.executeJavaScript(
        `({title:document.title,heading:document.querySelector('h1')?.textContent,roles:[...document.querySelectorAll('.folio h2')].map(x=>x.textContent),background:getComputedStyle(document.body).backgroundColor})`,
      )
      assert.equal(index.roles.length, 6)
      assert.equal(index.background, 'rgb(245, 243, 237)')
      await writeFile(join(directory, 'atlas-index.png'), (await atlas.capturePage()).toPNG())
      await atlas.executeJavaScript(
        `document.querySelector('a.cover[href="deep-researcher.html"]').click(); null`,
        true,
      )
      await until(() => atlas.getURL().endsWith('/deep-researcher.html') && !atlas.isLoading())
      const detail = await atlas.executeJavaScript(
        '({title:document.title,heading:document.querySelector("h1")?.textContent})',
      )
      await writeFile(join(directory, 'atlas-detail.png'), (await atlas.capturePage()).toPNG())
      await command({ action: 'back', id: 'atlas' })
      await until(() => atlas.getURL() === atlasUrl && !atlas.isLoading())
      await command({ action: 'reload', id: 'atlas' })
      await until(() => atlas.getURL() === atlasUrl && !atlas.isLoading())
      await writeFile(
        join(directory, 'atlas.json'),
        JSON.stringify({ url: atlasUrl, index, detail, back: true, reload: true }, null, 2),
      )
    }
    dispose()
    assert.equal(view(), undefined)
    console.log(
      JSON.stringify({
        xFrameOptionsDeniedPageLoaded: true,
        isolated: true,
        navigation: true,
        resizedAndHidden: true,
        sessionSwitch: true,
        staleCloseIgnored: true,
        isolatedPopup: true,
        scopeStorageRetained: true,
        backgroundHidden: true,
        downloaded: true,
        printCancelled: true,
        pdfBytes: pdf.length,
        printNetworkDenied: true,
        cleanup: true,
      }),
    )
  } finally {
    dispose()
    main.destroy()
    server.close()
    app.quit()
  }
}
void run().catch(error => {
  console.error(error)
  app.exit(1)
})
