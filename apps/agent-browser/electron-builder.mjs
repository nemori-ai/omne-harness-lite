// Packs dist/app, which `pnpm run build` leaves, into out/: one unsigned app per platform, never an installer.
import { createRequire } from 'node:module'
import { HOST_PROTOCOL, HOST_PROTOCOL_KEY } from '@omne-harness/browser-host-local/host-protocol'
import afterPack from './scripts/fuses.ts'
import { PRODUCT_NAME } from './scripts/build.ts'

const electron = createRequire(import.meta.url)('electron/package.json')

/** @type {import('electron-builder').Configuration} */
export default {
  appId: 'ai.nemori.omne.agent-browser',
  productName: PRODUCT_NAME,
  electronVersion: electron.version,
  asar: true,
  npmRebuild: false,
  nodeGypRebuild: false,
  directories: { app: 'dist/app', output: 'out' },
  files: ['**/*', '!**/*.map', '!node_modules{,/**/*}'],
  afterPack,
  mac: {
    target: ['dir'],
    identity: null,
    extendInfo: { LSUIElement: true, [HOST_PROTOCOL_KEY]: HOST_PROTOCOL },
  },
}
