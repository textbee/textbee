import { Injectable } from '@nestjs/common'
import { DeviceAlertChannel } from './device-alert-channel'

// The dashboard notice reads the open episodes that list this channel
// (devices.offlineCount and its texts), so sending is recording the key. It
// goes away by itself when the heartbeat closes the episode.
@Injectable()
export class InAppAlertChannel implements DeviceAlertChannel {
  readonly key = 'inApp'
  readonly defaults = { enabled: true, backOnline: false }

  async offline(): Promise<void> {}
}
