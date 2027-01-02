// How the server builds the choices of the link page from the account's
// devices. Pure functions: the service loads the records and calls these.
import { isIP } from 'net'
import { canonicalAddress, rawAddress } from '../common/client-address'
import { serverHash } from './device-link-input'
import { turnedOffByAccount } from '../gateway/schemas/device.schema'
import type { DeviceLinkMode, NetworkMatch, SeenNetwork } from './schemas/device-link.schema'

const MINUTE_MS = 60 * 1000
const MIN_ONLINE_WINDOW_MS = 65 * MINUTE_MS
const DEFAULT_INTERVAL_MINUTES = 30
const DEFAULT_NAME_BASE_MAX = 56

export const TEXTS = {
  M1: 'This phone is connected to another textbee account. Log in to that account. To use this phone with a new account, open the textbee app, go to Settings and tap Disconnect Device first.',
  // The page shows the last activity on the option's own line
  W1: 'Choose this only if it is the same phone.',
  // True also after a factory reset, when no other phone uses the device
  W2SignIn:
    'If another phone uses this device now, that phone stops sending and receiving SMS.',
  W2HandMade:
    'If another phone uses this device now, both phones share it. Disconnect the other phone first.',
  // Shown whenever the network match is not strong, also for a loose match
  differentNetwork:
    'Choose a device only if it is this same phone. If you are not sure, choose Add as a new device.',
  // The same, when the phone can only come back as its own device
  differentNetworkOwn: 'Choose the device only if it is this same phone. If not, click Cancel.',
}

// After a change of plan an account can have more active devices than allowed
const limitReason = (limit: number, active: number) => {
  if (active > limit) {
    return `Your plan allows ${limit} active ${limit === 1 ? 'device' : 'devices'}, and ${active} are on.`
  }
  return limit === 1
    ? 'Your plan allows 1 active device, and it is in use.'
    : `Your plan allows ${limit} active devices, and all of them are in use.`
}

/**
 * The link page's text at the device limit. Another phone belongs on a device
 * of its own, so it names no way to take one over.
 */
export function m2Text(limit: number, canUpgrade = false, active = limit): string {
  const off =
    active > limit
      ? `Turn off ${active - limit + 1}`
      : limit === 1
        ? 'Turn that device off'
        : 'Turn off one you do not use'
  const fix = canUpgrade ? `${off} or upgrade your plan` : off
  return `${limitReason(limit, active)} ${fix}, then add this phone as a new device.`
}

/** The phone's text when the device limit stopped a sign-in. */
export function phoneLimitText(limit: number, canUpgrade = false, active = limit): string {
  const off =
    active > limit ? `turn off ${active - limit + 1} devices` : 'turn off a device you do not use'
  const fix = canUpgrade ? `${off}, or upgrade your plan.` : `${off}.`
  return `This phone was not connected. ${limitReason(limit, active)} Start again and ${fix}`
}

export type ChoiceDevice = {
  _id: { toString(): string }
  name?: string
  brand?: string
  model?: string
  enabled?: boolean
  lastHeartbeat?: Date
  heartbeatIntervalMinutes?: number
  phoneId?: string
  phoneSigner?: string
  // 'sign-in' or 'heartbeat'; missing counts as heartbeat
  phoneIdSource?: string
  // A live sign-in key is tied to this device
  hasSignInKey?: boolean
  // Why the device is off, when the user did not turn it off, and since when
  turnedOffBy?: string
  turnedOffAt?: Date
}

export type ChoiceRequest = {
  brand: string
  model: string
  phoneId?: string
  phoneSigner?: string
  requestDeviceId?: string
}

export type Match = 'same-phone' | 'other' | 'unknown'

export type Warning = { code: 'W1' | 'W2' | 'M2'; text: string }

// The "Turn this device on" box for a device that is off. allowed is false
// when turning it on would pass the plan's device limit; default is then false.
// disconnectedAt: when the account turned it off outside the app, or null.
export type TurnOnChoice = { default: boolean; allowed: boolean; disconnectedAt: string | null }

export type DeviceOption = {
  type: 'reconnect'
  deviceId: string
  name: string | null
  brand: string | null
  model: string | null
  lastSeenAt: string | null
  enabled: boolean
  match: Match
  warning: Warning | null
  allowed: boolean
  group: 'main' | 'replace'
  // null for a device that is on
  turnOn: TurnOnChoice | null
}

export type NewOption = {
  type: 'new'
  allowed: boolean
  warning: Warning | null
  group: 'main'
}

// The next plan with room for more devices; its deviceLimit is null for no limit
export type DeviceUpgrade = { plan: string; name: string; deviceLimit: number | null }

export type DeviceLimitInfo = {
  limit: number | null
  active: number
  reached: boolean
  // Set only at the limit, when the page may offer a bigger plan
  upgrade: DeviceUpgrade | null
}

export type Choices = {
  mode: DeviceLinkMode
  suggested: string | null
  message: string | null
  defaultName: string
  deviceLimit: DeviceLimitInfo
  options: Array<DeviceOption | NewOption>
}

export type ChoiceInput = {
  request: ChoiceRequest
  devices: ChoiceDevice[]
  // The device named by requestDeviceId when it is in another account
  otherAccountDevice?: ChoiceDevice | null
  // null: no limit
  limit: number | null
  activeCount: number
  upgrade?: DeviceUpgrade | null
  // Same address kind and address (IPv6: same first 64 bits). A looser match
  // only spares the typed code; everything else needs this one.
  strongSameNetwork: boolean
  now: Date
  // A device of the account the dashboard asked to reconnect; suggested like
  // any reconnect, so only with a strong network match. Any other id is ignored.
  preferredDeviceId?: string
}

const same = (a: string | undefined, b: string | undefined) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  a.trim().toLowerCase() === b.trim().toLowerCase()

export function classify(device: ChoiceDevice, request: ChoiceRequest): Match {
  if (!device.phoneId || !device.phoneSigner) return 'unknown'
  if (!request.phoneSigner || request.phoneSigner !== device.phoneSigner) return 'unknown'
  if (request.phoneId && request.phoneId === device.phoneId) {
    // Some cloned phones share one id, so the model must match too
    if (!same(device.brand, request.brand) || !same(device.model, request.model)) return 'other'
    // Any key of the account can make a heartbeat store an id; only a
    // completed sign-in proves the phone, so a heartbeat id is a candidate
    return device.phoneIdSource === 'sign-in' ? 'same-phone' : 'unknown'
  }
  return 'other'
}

// The dashboard's rule: the larger of 65 minutes and two intervals plus 5 minutes
export function isOnline(device: ChoiceDevice, now: Date): boolean {
  const last = device.lastHeartbeat ? new Date(device.lastHeartbeat).getTime() : NaN
  if (!Number.isFinite(last)) return false
  const interval =
    device.heartbeatIntervalMinutes && device.heartbeatIntervalMinutes > 0
      ? device.heartbeatIntervalMinutes
      : DEFAULT_INTERVAL_MINUTES
  const window = Math.max(MIN_ONLINE_WINDOW_MS, (2 * interval + 5) * MINUTE_MS)
  return now.getTime() - last <= window
}

export function defaultDeviceName(
  brand: string,
  model: string,
  devices: Array<{ name?: string }>,
): string {
  const base = `${brand.trim()} ${model.trim()}`.trim().slice(0, DEFAULT_NAME_BASE_MAX).trim()
  const taken = new Set(
    devices
      .map((device) => device.name?.trim().toLowerCase())
      .filter((name): name is string => !!name),
  )
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`
    if (!taken.has(name.toLowerCase())) return name
  }
}

const byNewestHeartbeat = (a: ChoiceDevice, b: ChoiceDevice) =>
  (b.lastHeartbeat ? new Date(b.lastHeartbeat).getTime() : 0) -
  (a.lastHeartbeat ? new Date(a.lastHeartbeat).getTime() : 0)

const idOf = (device: ChoiceDevice) => device._id.toString()

export function buildChoices(input: ChoiceInput): Choices {
  const { request, devices, limit, activeCount, now } = input
  const strong = input.strongSameNetwork
  const limitReached = limit !== null && activeCount >= limit
  const deviceLimit: DeviceLimitInfo = {
    limit,
    active: activeCount,
    reached: limitReached,
    upgrade: limitReached ? (input.upgrade ?? null) : null,
  }
  const defaultName = defaultDeviceName(request.brand, request.model, devices)
  const match = new Map(devices.map((device) => [idOf(device), classify(device, request)]))

  const warningFor = (device: ChoiceDevice): Warning | null => {
    const kind = match.get(idOf(device))
    if (kind === 'other') {
      return { code: 'W2', text: device.hasSignInKey ? TEXTS.W2SignIn : TEXTS.W2HandMade }
    }
    if (kind === 'unknown' && (!strong || isOnline(device, now))) {
      return { code: 'W1', text: TEXTS.W1 }
    }
    return null
  }
  // A device that is off can always be chosen; at the limit it connects and
  // stays off. In choose mode it is turned on by default, as before the box
  // existed; in reconnect-only mode only after a dashboard disconnect.
  const turnOnFor = (device: ChoiceDevice, mode: DeviceLinkMode): TurnOnChoice | null => {
    if (device.enabled === true) return null
    const disconnected = turnedOffByAccount(device)
    const at = disconnected && device.turnedOffAt ? new Date(device.turnedOffAt) : null
    return {
      allowed: !limitReached,
      default: !limitReached && (mode === 'choose' || disconnected),
      disconnectedAt: at && Number.isFinite(at.getTime()) ? at.toISOString() : null,
    }
  }
  const deviceOption = (
    device: ChoiceDevice,
    group: 'main' | 'replace',
    mode: DeviceLinkMode = 'choose',
  ): DeviceOption => ({
    type: 'reconnect',
    deviceId: idOf(device),
    name: device.name ?? null,
    brand: device.brand ?? null,
    model: device.model ?? null,
    lastSeenAt: device.lastHeartbeat ? new Date(device.lastHeartbeat).toISOString() : null,
    enabled: device.enabled === true,
    match: match.get(idOf(device)) ?? 'unknown',
    warning: warningFor(device),
    allowed: true,
    group,
    turnOn: turnOnFor(device, mode),
  })

  // The phone names the Device ID it had
  let onlyCandidate: ChoiceDevice | undefined
  // A named unknown device of another brand or model is listed, not suggested
  let namedOther: ChoiceDevice | undefined
  if (request.requestDeviceId) {
    const own = devices.find((device) => idOf(device) === request.requestDeviceId)
    const ownMatch = own ? match.get(idOf(own)) : undefined
    if (own && ownMatch === 'same-phone') {
      // The device keeps its enabled state unless the box turns it on
      const option = deviceOption(own, 'main', 'reconnect-only')
      return {
        mode: 'reconnect-only',
        suggested: strong ? idOf(own) : null,
        message: strong ? null : TEXTS.differentNetworkOwn,
        defaultName,
        deviceLimit,
        options: [option],
      }
    }
    if (own && ownMatch === 'unknown') {
      if (same(own.brand, request.brand) && same(own.model, request.model)) onlyCandidate = own
      else namedOther = own
    }
    if (
      !own &&
      input.otherAccountDevice &&
      classify(input.otherAccountDevice, request) === 'same-phone'
    ) {
      return {
        mode: 'blocked',
        suggested: null,
        message: TEXTS.M1,
        defaultName,
        deviceLimit,
        options: [],
      }
    }
  }

  const samePhones = devices
    .filter((device) => match.get(idOf(device)) === 'same-phone')
    .sort(byNewestHeartbeat)
  const candidates = onlyCandidate
    ? [onlyCandidate]
    : devices
        .filter(
          (device) =>
            match.get(idOf(device)) === 'unknown' &&
            same(device.brand, request.brand) &&
            same(device.model, request.model),
        )
        .sort(byNewestHeartbeat)

  let suggested: string | null
  if (namedOther) {
    suggested = null
  } else if (!onlyCandidate && samePhones.length > 0) {
    // The reinstall case
    suggested = idOf(samePhones[0])
  } else if (candidates.length === 0) {
    suggested = 'new'
  } else if (candidates.length === 1) {
    suggested = idOf(candidates[0])
  } else {
    suggested = null
  }

  // Other phones of the same model stay in the main list
  const otherSameModel = devices
    .filter(
      (device) =>
        match.get(idOf(device)) === 'other' &&
        same(device.brand, request.brand) &&
        same(device.model, request.model),
    )
    .sort(byNewestHeartbeat)

  const mainIds = new Set<string>()
  const main: ChoiceDevice[] = []
  const named = namedOther ? [namedOther] : []
  for (const device of [...samePhones, ...named, ...candidates, ...otherSameModel]) {
    if (mainIds.has(idOf(device))) continue
    mainIds.add(idOf(device))
    main.push(device)
  }
  const rest = devices.filter((device) => !mainIds.has(idOf(device))).sort(byNewestHeartbeat)

  // Adding is always listed, and off at the limit
  const newOption: NewOption = {
    type: 'new',
    allowed: !limitReached,
    warning: limitReached ? { code: 'M2', text: m2Text(limit as number, !!deviceLimit.upgrade, activeCount) } : null,
    group: 'main',
  }

  const options: Array<DeviceOption | NewOption> = [
    ...main.map((device) => deviceOption(device, 'main')),
    newOption,
    ...rest.map((device) => deviceOption(device, 'replace')),
  ]

  const preferred = input.preferredDeviceId
    ? options.find(
        (entry): entry is DeviceOption =>
          entry.type === 'reconnect' && entry.deviceId === input.preferredDeviceId,
      )
    : undefined
  // Reconnect is for the same phone, so another phone's device is not picked
  if (preferred?.group === 'main' && preferred.match !== 'other') suggested = preferred.deviceId

  if (suggested === 'new' && !newOption.allowed) suggested = null
  if (suggested && suggested !== 'new') {
    const option = options.find(
      (entry): entry is DeviceOption => entry.type === 'reconnect' && entry.deviceId === suggested,
    )
    if (!option?.allowed) suggested = null
  }

  // Without a strong network match no reconnect is selected
  let message: string | null = null
  if (!strong && suggested && suggested !== 'new') {
    suggested = null
    message = TEXTS.differentNetwork
  }

  // Only a same-phone match is suggested without a warning
  const picked = options.find(
    (entry): entry is DeviceOption => entry.type === 'reconnect' && entry.deviceId === suggested,
  )
  if (picked?.match === 'unknown' && !picked.warning) {
    picked.warning = { code: 'W1', text: TEXTS.W1 }
  }

  return { mode: 'choose', suggested, message, defaultName, deviceLimit, options }
}

/**
 * True when the device limit keeps a new phone out. A device that is or may
 * be this phone means a reconnect, so the limit is not what stops it. So does
 * a message: a device was suggested and only the network took that back.
 */
export function limitBlocks(choices: Choices): boolean {
  return (
    choices.mode === 'choose' &&
    choices.deviceLimit.reached &&
    choices.suggested === null &&
    choices.message === null &&
    !choices.options.some(
      (entry) =>
        entry.type === 'reconnect' &&
        (entry.match === 'same-phone' || (entry.match === 'unknown' && entry.group === 'main')),
    )
  )
}

export type ChosenOption =
  | { ok: true; action: 'new' }
  // turnOn: set for a device that is off
  | { ok: true; action: 'reconnect'; option: DeviceOption; turnOn?: boolean }
  | { ok: false; reason: 'choice' | 'limit' }

/**
 * Checks a choice of the page against a fresh list. makesRoom: the same
 * approval turns off enough other devices, so the limit does not apply.
 */
export function checkChoice(
  choices: Choices,
  choice: { action: 'new' } | { action: 'reconnect'; deviceId: string; turnOn?: boolean },
  makesRoom = false,
): ChosenOption {
  if (choices.mode === 'blocked') return { ok: false, reason: 'choice' }
  if (choice.action === 'new') {
    const option = choices.options.find((entry) => entry.type === 'new')
    if (!option) return { ok: false, reason: 'choice' }
    return option.allowed || makesRoom ? { ok: true, action: 'new' } : { ok: false, reason: 'limit' }
  }
  const option = choices.options.find(
    (entry): entry is DeviceOption =>
      entry.type === 'reconnect' && entry.deviceId === choice.deviceId,
  )
  if (!option) return { ok: false, reason: 'choice' }
  if (!option.allowed) return { ok: false, reason: 'limit' }
  if (!option.turnOn) return { ok: true, action: 'reconnect', option }
  // A page without the box sends nothing: the rule of the mode decides
  const turnOn = choice.turnOn ?? choices.mode !== 'reconnect-only'
  if (turnOn && !option.turnOn.allowed && !makesRoom) return { ok: false, reason: 'limit' }
  return { ok: true, action: 'reconnect', option, turnOn }
}

export type NetworkFacts = {
  netKind?: 'v4' | 'v6'
  netHash?: string
  asn?: number
  country?: string
}

/** The network of an address: its kind and a server hash of the address or its /64. */
export function networkFacts(
  ip: string | undefined,
  asn: number | undefined,
  country: string | undefined,
): NetworkFacts {
  const facts: NetworkFacts = {}
  const address = rawAddress(ip)
  const network = canonicalAddress(address)
  if (address && network) {
    facts.netKind = isIP(address) === 4 ? 'v4' : 'v6'
    facts.netHash = serverHash('net', network)
  }
  if (asn !== undefined) facts.asn = asn
  if (country) facts.country = country
  return facts
}

// The phone's create facts and the networks of its later calls
export type PhoneNetworks = NetworkFacts & { seenNetworks?: SeenNetwork[] }

// What an Android browser reports about the phone it runs on; recorded only
export type BrowserDevice = { model?: string; platform?: string }

const sameAddress = (a: NetworkFacts, b: NetworkFacts) =>
  !!a.netKind && a.netKind === b.netKind && !!a.netHash && a.netHash === b.netHash

const sameAsnAndCountry = (a: NetworkFacts, b: NetworkFacts) =>
  a.asn !== undefined && a.asn === b.asn && !!a.country && a.country === b.country

/** The browser runs on Android and reports the model the phone sent. */
export function sameModel(phoneModel: string | undefined, browser: BrowserDevice | undefined): boolean {
  if (browser?.platform?.trim().toLowerCase() !== 'android') return false
  const phone = phoneModel?.trim().toLowerCase()
  return !!phone && phone === browser.model?.trim().toLowerCase()
}

/**
 * Which rule matches the browser to the phone. exact: the create address.
 * seen: an address of a later call of the app. mixed: different address
 * kinds with the same network number and country.
 */
export function networkMatch(phone: PhoneNetworks, browser: NetworkFacts): NetworkMatch {
  if (sameAddress(phone, browser)) return 'exact'
  if ((phone.seenNetworks ?? []).some((seen) => sameAddress(seen, browser))) return 'seen'
  if (!phone.netKind || !browser.netKind || phone.netKind === browser.netKind) return 'none'
  return sameAsnAndCountry(phone, browser) ? 'mixed' : 'none'
}

/** The create address or an address of a later call; for IPv6 the same first 64 bits. */
export function strongSameNetwork(phone: PhoneNetworks, browser: NetworkFacts): boolean {
  const match = networkMatch(phone, browser)
  return match === 'exact' || match === 'seen'
}

/** The strong match, or different address kinds with the same network number and country. */
export function sameNetwork(phone: PhoneNetworks, browser: NetworkFacts): boolean {
  return networkMatch(phone, browser) !== 'none'
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })

/**
 * The email names the device by the brand and model the phone reported, which every
 * Android build sends. The name the phone sent goes in brackets, and is empty when it adds nothing.
 */
export function emailDeviceNames(
  brand: string | undefined,
  model: string | undefined,
  name: string,
): { deviceModel: string; customName: string } {
  const deviceModel = [brand, model].map((part) => part?.trim()).filter(Boolean).join(' ') || name
  const same = name.trim().toLowerCase() === deviceModel.toLowerCase()
  return { deviceModel, customName: name.trim() && !same ? name.trim() : '' }
}

/** "Canada (approximate)", or "" when the region is not known. */
export function knownPlace(country: string | undefined): string {
  // ZZ is the standard code for an unknown region
  if (!country || country.toUpperCase() === 'ZZ') return ''
  let name: string | undefined
  try {
    name = regionNames.of(country)
  } catch {
    name = undefined
  }
  return name && name !== country ? `${name} (approximate)` : ''
}

/** "Canada (approximate)", or "Unknown place". */
export function placeLabel(country: string | undefined): string {
  return knownPlace(country) || 'Unknown place'
}
