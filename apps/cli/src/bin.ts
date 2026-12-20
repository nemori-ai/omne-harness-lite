#!/usr/bin/env node
import { enableCompileCache } from 'node:module'

const argv = process.argv.slice(2)
if (argv.length !== 1 || (argv[0] !== '--version' && argv[0] !== '--help')) {
  try {
    enableCompileCache()
  } catch {}
}

const { runCliMain } = await import('./main.ts')
runCliMain(argv)
