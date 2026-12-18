/** Only reviewed, public install destinations. No member, invite or pairing data. */
export type PhoneInstall = {
  ios?: string
  android?: string
  shortcut?: string
  connect?: boolean
  /** Only a gateway with its own phone routes may supply its install options. */
  entrance?: 'approved'
}

export function phoneOptionsFor(
  account:
    | {
        friendGateway?: boolean
        phoneInstall?: PhoneInstall
      }
    | null
    | undefined,
): PhoneInstall | undefined {
  if (!account || (account.friendGateway && account.phoneInstall?.entrance !== 'approved')) return
  return account.phoneInstall
}

export function phoneInstall(config?: PhoneInstall): PhoneInstall {
  const allowed = (url: string | undefined, pattern: RegExp) =>
    typeof url === 'string' && pattern.test(url) ? url : undefined
  return {
    connect: config?.connect === true,
    ios: allowed(
      config?.ios,
      /^https:\/\/(?:testflight\.apple\.com\/join\/[A-Za-z0-9]{6,32}|apps\.apple\.com\/(?:[a-z]{2}\/)?app\/(?:[a-zA-Z0-9-]+\/)?id[0-9]+)$/,
    ),
    android: allowed(
      config?.android,
      /^https:\/\/play\.google\.com\/(?:apps\/testing\/[a-zA-Z0-9._]+|store\/apps\/details\?id=[a-zA-Z0-9._]+|apps\/internaltest\/[a-zA-Z0-9_-]+)$/,
    ),
    shortcut: allowed(config?.shortcut, /^https:\/\/www\.icloud\.com\/shortcuts\/[a-fA-F0-9]{32}$/),
  }
}
