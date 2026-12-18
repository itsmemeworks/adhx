/** New group members start private. After joining, use the account's current preference. */
export function inviteAudience(privateDefault: boolean) {
  return privateDefault
    ? {
        summary: 'New saves start as Just for me.',
        choice: 'Turn off Just for me on a save to share it and its note.',
      }
    : {
        summary: 'Your friends see new saves and notes by default.',
        choice: 'Choose Just for me to keep a save private.',
      }
}
