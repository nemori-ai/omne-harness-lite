import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

// C5: a package may carry a WebAssembly module. The chip's number comes from a module compiled in a worker
// started from this plugin's own files; a module that only bears the name does not get in at all.
const WASM_CHIP = fileURLToPath(new URL('./fixtures/tenant-plugins/wasm-chip', import.meta.url))

test('一份带 `.wasm` 的 Plugin 装得上，它的模块在页面的后台线程里编译并算出结果', async ({
  launchApp,
  server,
}) => {
  const { page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'wasm-chip', WASM_CHIP)
  await expect(page.locator('[data-omne-part="wasm-chip.card"]')).toHaveText('模块答 42', {
    timeout: 30_000,
  })
})

test('第一个字节改掉的模块装不上，原因写明是哪个文件', async ({ launchApp, server }, testInfo) => {
  const { page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  const broken = testInfo.outputPath('wasm-chip-broken')
  mkdirSync(broken, { recursive: true })
  for (const path of ['plugin.json', 'chip.js', 'worker.js'])
    writeFileSync(join(broken, path), readFileSync(join(WASM_CHIP, path)))
  const bytes = new Uint8Array(readFileSync(join(WASM_CHIP, 'kernel.wasm')))
  bytes[0] = 0x01
  writeFileSync(join(broken, 'kernel.wasm'), bytes)
  await expect(
    publish(assets, tenant, 'plugin', 'wasm-chip', broken, 'e2e-wasm-chip-broken'),
  ).rejects.toThrow(/commit wasm-chip/u)
  await expect(page.locator('[data-omne-part="wasm-chip.card"]')).toHaveCount(0)
})
