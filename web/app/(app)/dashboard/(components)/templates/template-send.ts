import type { MessageTemplate } from '@/lib/api'
import { renderTemplate, requiredVariables } from '../bulk-send/bulk-csv'

/**
 * For a reply box with no variable inputs: the text to fix before a send,
 * when it came from a template and still has {{ name }} in it. A variable
 * with a default needs no fix: the default is sent.
 */
export function unfilledVariablesText(
  picked: MessageTemplate | null,
  text: string
): string | null {
  if (!picked) return null
  const names = requiredVariables(text)
  if (!names.length) return null
  const list = names.map((name) => `{{ ${name} }}`).join(', ')
  return `Replace ${list} with your text before you send.`
}

/**
 * The text a reply sends: template text with its defaults filled in, or
 * typed text as it is. Counts and checks use it.
 */
export function templateSentText(picked: MessageTemplate | null, text: string): string {
  return picked ? renderTemplate(text, {}) : text
}

/**
 * Send fields for a reply: an unchanged template goes by its id, so the
 * server counts the use. Edited template text goes with its defaults filled
 * in. Typed text goes as it is.
 */
export function templateSendFields(
  picked: MessageTemplate | null,
  text: string
): { message: string } | { templateId: string } {
  if (!picked) return { message: text }
  return text === picked.body
    ? { templateId: picked.id }
    : { message: templateSentText(picked, text) }
}
