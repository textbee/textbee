// Whether this server can push to devices. On by default; only the start of the
// API turns it off, so the answer cannot change while messages are on the way.
let off = false

export const PUSH_OFF_WARNING =
  'Push is off because the FIREBASE_* values are empty. Devices ask the server for their messages, about every minute.'

export function pushIsOff(): boolean {
  return off
}

export function turnPushOff(): void {
  off = true
}
