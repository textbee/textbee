import { createHash } from 'crypto'
import { AppScope, SHEETS_APP_SCOPE } from '../auth/schemas/api-key.schema'

/** The clientKey that the sign-in of textbee for Google Sheets sends. */
export const SHEETS_CLIENT_KEY = createHash('sha256')
  .update('textbee-sheets')
  .digest('hex')
  .slice(0, 24)

/** The scope of the key a connection gets, or undefined for the usual app routes. */
export const appScopeOf = (connection: {
  clientKey?: string
}): AppScope | undefined =>
  connection.clientKey === SHEETS_CLIENT_KEY ? SHEETS_APP_SCOPE : undefined
