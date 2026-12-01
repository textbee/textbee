'use client'

import UpdateAppModal from '@/app/(app)/dashboard/(components)/devices/update-app-modal'
import { JoinCommunityModal } from '@/components/shared/join-community-modal'
import { SurveyModal } from '@/components/shared/survey-modal'
import { useCurrentUser } from '@/lib/api'
import { isNewAccountQuiet } from './new-account-quiet'

// The dashboard's original load-time dialogs, unchanged. Mounted only while the
// engine is off. See LegacyAlertStack.
export function LegacyModalHost() {
  const { data: user } = useCurrentUser()
  return (
    <>
      <SurveyModal />
      <UpdateAppModal />
      {/* The banner waits for new accounts, and so does its follow-up */}
      {!isNewAccountQuiet(user) && <JoinCommunityModal />}
    </>
  )
}
