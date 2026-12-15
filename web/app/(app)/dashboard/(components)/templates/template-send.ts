import type { MessageTemplate } from '@/lib/api'
import { extractTemplateVariables } from '../bulk-send/bulk-csv'

/**
 * For a reply box with no variable inputs: the text to fix before a send,
 * when it came from a template and still has {{ name }} in it.
 */
export function unfilledVariablesText(
  picked: MessageTemplate | null,
  text: string
): string | null {
  if (!picked) return null
  const names = extractTemplateVariables(text)
  if (!names.length) return null
  const list = names.map((name) => `{{ ${name} }}`).join(', ')
  return `Replace ${list} with your text before you send.`
}

/**
 * Send fields for a reply: an unchanged template goes by its id, so the
 * server counts the use. Any other text goes as it is.
 */
export function templateSendFields(
  picked: MessageTemplate | null,
  text: string
): { message: string } | { templateId: string } {
  return picked && text === picked.body
    ? { templateId: picked.id }
    : { message: text }
}
