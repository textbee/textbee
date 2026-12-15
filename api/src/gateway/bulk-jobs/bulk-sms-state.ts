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

// Rows no wave has pushed and no phone was handed. The status sweep turns
// a row pending for 20 minutes unknown, for example a wave delayed that long.
export const UNSENT = {
  status: { $in: ['pending', 'unknown'] },
  'metadata.pushJob': { $exists: false },
  [WAVE_RUN]: { $exists: false },
  'metadata.handedTo': { $exists: false },
} as const

// A row waiting for its wave again is pending, without the timeout note
export const WAITING = { status: 'pending' } as const
