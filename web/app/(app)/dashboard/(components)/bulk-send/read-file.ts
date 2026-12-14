import { FILE_MESSAGES, FileReadError, fileKind, parseFile, type ParsedFile } from './bulk-file'

type WorkerReply = { ok: true; file: ParsedFile } | { ok: false; message: string | null }

// A file that takes longer than this to read is too big for the page
export const PARSE_TIMEOUT_MS = 30_000

function makeWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null
  try {
    return new Worker(new URL('./parse-file.worker.ts', import.meta.url))
  } catch {
    return null
  }
}

function inWorker(worker: Worker, name: string, buffer: ArrayBuffer): Promise<WorkerReply> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      worker.terminate()
      reject(new FileReadError(FILE_MESSAGES.tooSlow))
    }, PARSE_TIMEOUT_MS)
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      clearTimeout(timer)
      worker.terminate()
      resolve(event.data)
    }
    worker.onerror = (event) => {
      event.preventDefault()
      clearTimeout(timer)
      worker.terminate()
      reject(new FileReadError(FILE_MESSAGES.readerStopped))
    }
    worker.postMessage({ name, buffer }, [buffer])
  })
}

/**
 * Reads a CSV or xlsx file in a web worker. Only when the browser cannot
 * start a worker does the page parse the file itself.
 */
export async function readBulkFile(file: File): Promise<ParsedFile> {
  const kind = fileKind(file.name)
  if (kind === 'xls') throw new FileReadError(FILE_MESSAGES.xls)
  const unreadable =
    kind === 'xlsx' ? FILE_MESSAGES.unreadableXlsx : FILE_MESSAGES.unreadableCsv
  const buffer = await file.arrayBuffer()

  const worker = makeWorker()
  if (worker) {
    const reply = await inWorker(worker, file.name, buffer)
    if (reply.ok) return reply.file
    throw new FileReadError(reply.message ?? unreadable)
  }
  try {
    return await parseFile({ name: file.name, buffer })
  } catch (error) {
    if (error instanceof FileReadError) throw error
    throw new FileReadError(unreadable)
  }
}

/** A key for the file's content, so one upload is never sent as two jobs. */
export async function fileDigest(file: File): Promise<string> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    // No digest outside a secure page; name, size and time stand in
    return `${file.name}:${file.size}:${file.lastModified}`
  }
}
