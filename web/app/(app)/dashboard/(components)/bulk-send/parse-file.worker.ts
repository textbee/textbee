// Parses an uploaded file off the main thread, so a large file does not
// freeze the page.

import { FileReadError, parseFile } from './bulk-file'

self.onmessage = async (event: MessageEvent<{ name: string; buffer: ArrayBuffer }>) => {
  try {
    self.postMessage({ ok: true, file: await parseFile(event.data) })
  } catch (error) {
    self.postMessage({
      ok: false,
      message: error instanceof FileReadError ? error.message : null,
    })
  }
}
