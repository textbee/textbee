'use client'

import { useBulkSend } from './use-bulk-send'
import SuccessPanel from './success-panel'
import UploadStep from './step-upload'
import MapStep from './step-map'
import ComposeStep from './step-compose'
import ReviewStep from './step-review'
import RecentBulkSends from './recent-bulk-sends'

export default function BulkSend() {
  const bulk = useBulkSend()

  return (
    <div className='space-y-4'>
      {bulk.isSuccess ? (
        <SuccessPanel bulk={bulk} />
      ) : (
        <>
          <UploadStep bulk={bulk} />
          <MapStep bulk={bulk} />
          <ComposeStep bulk={bulk} />
          <ReviewStep bulk={bulk} />
        </>
      )}
      <RecentBulkSends />
    </div>
  )
}
