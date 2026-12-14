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

export async function enqueueChunk(
  queue: Queue,
  jobId: string,
  afterRow?: string,
) {
  // One queue job per chunk; a repeated add of the same chunk is ignored
  await queue.add(
    MATERIALIZE_JOB,
    { jobId },
    { jobId: `${jobId}:${afterRow ?? 'first'}`, ...RETRIES },
  )
}

export async function enqueueUnpark(queue: Queue, jobId: string, key: string) {
  await queue.add(
    UNPARK_JOB,
    { jobId },
    { jobId: `${jobId}:unpark:${key}`, ...RETRIES },
  )
}
