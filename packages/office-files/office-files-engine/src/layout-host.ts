import { rmSync } from 'node:fs'
import { basename } from 'node:path'
import {
  ConversionError,
  createConverter,
  type ConverterOptions,
  type RenderImagesRequest,
} from '@deepseek-ai/libreoffice-kit'
import type { LayoutAnswer, LayoutJob } from './layout-job.ts'
import { withContrast, wordsOn } from './layout-measure.ts'

/** The program of one job: it asks the layout program, tells the answer and ends. */
async function answered(job: LayoutJob): Promise<LayoutAnswer> {
  const options: ConverterOptions = {
    timeoutMs: job.timeMs,
    maxInputBytes: job.fileBytes,
    fontMetadataCacheDirectory: job.fonts,
  }
  const converter = await createConverter(options)
  try {
    if (job.act === 'recalculate') {
      const { missingFonts } = await converter.recalculate({
        inputPath: job.input,
        outputPath: job.output,
      })
      return { done: { fonts: missingFonts, pictures: [], pages: 0, laid: [] } }
    }
    const { sheet, range } = job
    const isText = job.input.endsWith('.docx')
    const pdf = `${job.input}.pdf`
    const printed = await converter.convert({ inputPath: job.input, outputPath: pdf })
    const count = printed.pageCount ?? 0
    // Of a longer file the first pages are shown, and how many there are is told.
    const isLonger = !job.input.endsWith('.xlsx') && count > job.images
    const first = Array.from({ length: job.images }, (_, at) => at + 1)
    const pages = job.pages ?? (isLonger ? first : undefined)
    const request: RenderImagesRequest = {
      // Drawn from the document itself a text shows the lines that help who writes it: its pages are drawn from the PDF.
      inputPath: isText ? pdf : job.input,
      outputDir: job.output,
      dpi: job.dpi,
      maxPages: job.images,
      ...(pages !== undefined && { pages }),
      ...(sheet !== undefined && { sheet }),
      ...(range !== undefined && { range }),
    }
    const { images, missingFonts, pageCount } = await converter
      .renderImages(request)
      .catch((error: unknown) => {
        // Hidden slides are not printed, so they were not counted above.
        if (pages !== undefined || !String(error).includes('exceeds maxPages')) throw error
        return converter.renderImages({ ...request, pages: first })
      })
    const words = await wordsOn(pdf, pages)
    // A slide that is hidden is drawn and not printed: then no picture is known to be that of a page.
    const isSame = printed.pageCount === pageCount
    const laid = await Promise.all(
      words.map(page => {
        const picture = isSame ? images.find(each => each.page === page.number) : undefined
        return picture === undefined ? page : withContrast(page, picture.path)
      }),
    )
    return {
      done: {
        laid,
        fonts: [...new Set([...printed.missingFonts, ...missingFonts])],
        pages: pageCount,
        pictures: images.map(({ path, width, height, page, sheet: on, range: of }) => ({
          file: basename(path),
          width,
          height,
          ...(page !== undefined && { page }),
          ...(on !== undefined && { sheet: on }),
          ...(of !== undefined && { range: of }),
        })),
      },
    }
  } finally {
    await converter.dispose()
  }
}

let isTold = false
const job = JSON.parse(process.argv[2]!) as LayoutJob
// Who asked has the answer, or is gone: then nobody else takes away the copy of the file.
process.once('disconnect', () => {
  if (!isTold) rmSync(job.temporary, { recursive: true, force: true })
  process.exit()
})
const failed = (error: unknown): LayoutAnswer => ({
  code: error instanceof ConversionError ? error.code : 'failed',
  said: error instanceof Error ? error.message : String(error),
})
const answer = await answered(job).catch(failed)
process.send!(answer, () => {
  isTold = true
  process.disconnect()
})
