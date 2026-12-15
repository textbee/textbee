import { Injectable } from '@nestjs/common'
import { DeviceAlertChannel } from './device-alert-channel'

export const IN_APP_ALERT_DEFAULTS = { enabled: true, backOnline: false }

// The dashboard notice reads the open episodes that list this channel
// (devices.offlineCount and its texts), so sending is recording the key. It
// goes away by itself when the heartbeat closes the episode.
@Injectable()
export class InAppAlertChannel implements DeviceAlertChannel {
  readonly key = 'inApp'
  readonly defaults = IN_APP_ALERT_DEFAULTS

  async offline(): Promise<void> {}
}
