export const ONBOARDING_STEP_ORDER = [
  'verify_email',
  'download_app',
  'api_key',
  'register_device',
  'choose_plan',
  'first_message',
] as const

export type OnboardingStepId = (typeof ONBOARDING_STEP_ORDER)[number]

export const ONBOARDING_OPTIONAL_STEP_IDS: OnboardingStepId[] = [
  'download_app',
  // Older dashboards offered Skip here with sign-in; kept so their requests
  // still succeed. The dashboard ignores a skip of this step.
  'api_key',
  'choose_plan',
]
