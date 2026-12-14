import { FILE_MESSAGES, FileReadError, fileKind, parseFile, type ParsedFile } from './bulk-file'

type WorkerReply = { ok: true; file: ParsedFile } | { ok: false; message: string | null }

function inWorker(name: string, buffer: ArrayBuffer): Promise<WorkerReply> | null {
  if (typeof Worker === 'undefined') return null
  let worker: Worker
  try {
    worker = new Worker(new URL('./parse-file.worker.ts', import.meta.url))
  } catch {
    return null
  }
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      worker.terminate()
      resolve(event.data)
    }
    worker.onerror = (event) => {
      event.preventDefault()
      worker.terminate()
      reject(new Error('worker failed'))
    }
    worker.postMessage({ name, buffer }, [buffer])
  })
}

/** Reads a CSV or xlsx file in a web worker, or on the page where none runs. */
export async function readBulkFile(file: File): Promise<ParsedFile> {
  const kind = fileKind(file.name)
  if (kind === 'xls') throw new FileReadError(FILE_MESSAGES.xls)
  const unreadable =
    kind === 'xlsx' ? FILE_MESSAGES.unreadableXlsx : FILE_MESSAGES.unreadableCsv
  const buffer = await file.arrayBuffer()

  let reply: WorkerReply | null = null
  try {
    // The worker takes the buffer, so it gets its own copy
    reply = await inWorker(file.name, buffer.slice(0))
  } catch {
    reply = null
  }
  if (reply?.ok) return reply.file
  if (reply?.message) throw new FileReadError(reply.message)
  // No worker, or it failed for its own reasons: parse on the page
  try {
    return await parseFile({ name: file.name, buffer })
  } catch (error) {
    if (error instanceof FileReadError) throw error
    throw new FileReadError(unreadable)
  }
}
