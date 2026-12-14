// Fields a bulk job writes on its SMS rows, and the filters built on them

// Set while the job is paused: the row waits for a resume, with no queue job
export const PARKED = 'metadata.bulkParked'
// Set by the wave that pushes the row when push ownership is off, so a
// second wave with the same row pushes nothing
export const WAVE_RUN = 'metadata.bulkWaveRun'
// Set while a resume queues the row again
export const UNPARK_RUN = 'metadata.bulkUnpark'

// Far enough ahead that the status sweep and phone claims leave a parked row
export const PARKED_DUE_MS = 365 * 24 * 60 * 60 * 1000

// Rows no wave has pushed and no phone was handed
export const UNSENT = {
  status: 'pending',
  'metadata.pushJob': { $exists: false },
  [WAVE_RUN]: { $exists: false },
} as const
