// J-LV02 on the desktop, real gpt-live-1.1: on the call the person asks for a word in a file; the background
// session reads it, the call says it, and the background session stays a sub session after hanging up.
import { journey } from './lib.mjs'
import { judgeErrand, walkErrand } from './live-errand.mjs'

await journey('lv-c2', 'J-LV02 通话里办一件事（真实上游）', async d => {
  const walked = await walkErrand(d, 'lv-c2')
  try {
    const fails = judgeErrand(walked)
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await walked.desk.close()
  }
})
