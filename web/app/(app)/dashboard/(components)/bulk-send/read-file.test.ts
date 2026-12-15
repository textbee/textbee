import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILE_MESSAGES } from './bulk-file'
import { PARSE_TIMEOUT_MS, readBulkFile } from './read-file'

// A stand-in worker; the test decides how it answers
class FakeWorker {
  static last: FakeWorker | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: { preventDefault: () => void }) => void) | null = null
  terminated = false
  constructor() {
    FakeWorker.last = this
  }
  postMessage() {}
  terminate() {
    this.terminated = true
  }
}

const csv = () => new File(['name,phone\nAda,+15550100123'], 'list.csv', { type: 'text/csv' })

// Lets the read reach postMessage
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('readBulkFile', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    FakeWorker.last = null
  })

  it('parses on the page only when no worker can start', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('blocked')
        }
      }
    )
    const file = await readBulkFile(csv())
    expect(file.sheets[0].rows).toEqual([{ name: 'Ada', phone: '+15550100123' }])
  })

  it('says the reader stopped when the worker crashes, with no second parse', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const read = readBulkFile(csv())
    await settle()
    FakeWorker.last!.onerror!({ preventDefault: () => {} })

    await expect(read).rejects.toThrow(FILE_MESSAGES.readerStopped)
    expect(FakeWorker.last!.terminated).toBe(true)
  })

  it('stops a read that takes too long', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.stubGlobal('Worker', FakeWorker)
    const read = readBulkFile(csv())
    const failed = expect(read).rejects.toThrow(FILE_MESSAGES.tooSlow)

    await vi.advanceTimersByTimeAsync(PARSE_TIMEOUT_MS)

    await failed
    expect(FakeWorker.last!.terminated).toBe(true)
  })
})
