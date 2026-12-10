// Runs a documented write and kills its own process between the draft write and the rename.
import { localDurableFiles } from '../../src/durable-files.ts'

const [path, content] = process.argv.slice(2)
await localDurableFiles.write(path as string, async draft => {
  await draft.writeFile(content ?? '')
  process.kill(process.pid, 'SIGKILL')
})
