import { Queue } from 'bull'

export const BULK_JOBS_QUEUE = 'bulk-jobs'
// Turns the next chunk of rows into queued messages
export const MATERIALIZE_JOB = 'materialize'
// Queues the next chunk of parked messages again after a resume
export const UNPARK_JOB = 'unpark'

const RETRIES = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: true,
  removeOnFail: { age: 7 * 24 * 3600 },
}

export type ChunkData = { jobId: string; chain?: number; after?: string }

/**
 * Queues the chunk after afterRow for one chain of the job. The id is fixed
 * per chain and cursor, so a repeated add of a waiting chunk is ignored, and
 * the processor drops a chunk whose chain or cursor is no longer current.
 */
export async function enqueueChunk(
  queue: Queue,
  jobId: string,
  chain: number,
  afterRow?: string,
) {
  const after = afterRow ?? 'first'
  const data: ChunkData = { jobId, chain, after }
  const id = `${jobId}:${chain}:${after}`
  // A failed record keeps its id for days, and an add under that id is
  // ignored: drop it, so the stall sweep can queue the chunk again
  const old = await queue.getJob(id)
  if (old && (await old.isFailed())) await old.remove()
  await queue.add(MATERIALIZE_JOB, data, { jobId: id, ...RETRIES })
}

export async function enqueueUnpark(queue: Queue, jobId: string, key: string) {
  await queue.add(
    UNPARK_JOB,
    { jobId },
    { jobId: `${jobId}:unpark:${key}`, ...RETRIES },
  )
}
