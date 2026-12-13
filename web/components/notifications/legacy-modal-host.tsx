'use client'

import { useEffect, useState } from 'react'
import UpdateAppModal from '@/app/(app)/dashboard/(components)/devices/update-app-modal'
import { JoinCommunityModal } from '@/components/shared/join-community-modal'
import { SurveyModal } from '@/components/shared/survey-modal'
import { useCurrentUser } from '@/lib/api'
import { isNewAccountQuiet } from './new-account-quiet'

// The dashboard's original load-time dialogs, unchanged. Mounted unless the
// engine is on. When the engine takes over, only a dialog that is open stays,
// until the reader closes it. See LegacyAlertStack.
export function LegacyModalHost({
  active = true,
  onOpenChange,
}: {
  active?: boolean
  /** True while one of the dialogs is open. Must be stable. */
  onOpenChange?: (open: boolean) => void
}) {
  const { data: user } = useCurrentUser()
  const [survey, setSurvey] = useState(false)
  const [update, setUpdate] = useState(false)
  const [community, setCommunity] = useState(false)

  const open = survey || update || community
  useEffect(() => onOpenChange?.(open), [onOpenChange, open])
  useEffect(() => () => onOpenChange?.(false), [onOpenChange])

  return (
    <>
      {(active || survey) && <SurveyModal onOpenChange={setSurvey} />}
      {(active || update) && <UpdateAppModal onOpenChange={setUpdate} />}
      {/* The banner waits for new accounts, and so does its follow-up */}
      {(active ? !isNewAccountQuiet(user) : community) && (
        <JoinCommunityModal onOpenChange={setCommunity} />
      )}
    </>
  )
}
