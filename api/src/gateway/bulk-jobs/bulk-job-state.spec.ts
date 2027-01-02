import { HttpException } from '@nestjs/common'
import {
  BULK_JOB_ERRORS,
  assertTransition,
  transitionError,
} from './bulk-job-state'

describe('bulk job state machine', () => {
  it.each([
    ['rows', 'draft', null],
    ['rows', 'queued', BULK_JOB_ERRORS.notDraft],
    ['start', 'draft', null],
    ['start', 'running', BULK_JOB_ERRORS.notDraft],
    ['pause', 'queued', null],
    ['pause', 'running', null],
    ['pause', 'paused', null],
    ['pause', 'draft', BULK_JOB_ERRORS.notStarted],
    ['pause', 'completed', BULK_JOB_ERRORS.finished],
    ['resume', 'paused', null],
    ['resume', 'running', BULK_JOB_ERRORS.notPaused],
    ['resume', 'draft', BULK_JOB_ERRORS.notPaused],
    ['resume', 'cancelled', BULK_JOB_ERRORS.finished],
    ['cancel', 'draft', null],
    ['cancel', 'paused', null],
    ['cancel', 'failed', BULK_JOB_ERRORS.finished],
    ['cancel', 'cancelled', BULK_JOB_ERRORS.finished],
  ] as const)('%s from %s', (action, status, error) => {
    expect(transitionError(action, status)).toBe(error)
  })

  it('throws a 409 with the message', () => {
    try {
      assertTransition('resume', 'running')
      throw new Error('expected a conflict')
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException)
      expect((error as HttpException).getStatus()).toBe(409)
      expect((error as HttpException).getResponse()).toEqual({
        message: 'Job is not paused',
      })
    }
  })
})
