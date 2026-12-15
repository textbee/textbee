// Same limits as the API (POST /gateway/templates)
export const MAX_TEMPLATES = 100
export const MAX_TEMPLATE_NAME = 60
export const MAX_TEMPLATE_BODY = 1600

export const TEMPLATES_PATH = '/dashboard/messaging/templates'

export const EMPTY_TEMPLATES_TEXT =
  'No templates yet. Save a message as a template to reuse it.'

export const LIMIT_REACHED_TEXT = `You have ${MAX_TEMPLATES} templates, the most an account can hold. Delete one to save a new one.`

/** "12 / 60", with a thousands separator for the body limit. */
export function countLabel(length: number, max: number): string {
  return `${length.toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`
}

/** "Used 3 times", or "Not used yet". */
export function usageLabel(useCount: number): string {
  if (!useCount) return 'Not used yet'
  return `Used ${useCount.toLocaleString('en-US')} ${useCount === 1 ? 'time' : 'times'}`
}
