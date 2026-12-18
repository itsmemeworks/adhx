# Install the phone apps

**Start with your invitation.** Open it in your usual Safari or Chrome browser, choose a name and tap **Join**. If your host needs to approve you, keep that tab. Once your feed opens, you're in. You can watch, react, search and paste a link here.

**Who sees a save?** With a group link, new saves start as **Just for me**. To share a save and its note, turn off **Just for me** on the save or select **Your friends** on the web share form. A one-person invitation starts with shared saves instead. Check or change your default under **Settings → You**.

## Which way is yours?

To send a post straight from another app, tap **Add ADHX to Share** in the feed or **Settings → Phone app**. You only see options your host and browser support.

| Device              | Easiest option                                          | If you prefer the web                                  |
| ------------------- | ------------------------------------------------------- | ------------------------------------------------------ |
| [iPhone](#iphone)   | [TestFlight](#testflight) or the App Store when offered | Add an offered Shortcut or paste a post link           |
| [Android](#android) | Google Play when offered                                | Install from Chrome if available, or paste a post link |

**Already installed?** In the browser where you joined, go to **Settings → Phone app → Open the ADHX app**. In ADHX, tap **Connect this phone**. Back in the browser, check your name before tapping **Continue**. The native app can now use your account. You never need to send anyone a password or a pairing code.

## Android

- **Google Play**. Open the link with the Google account your host added as a tester. If asked, accept the test, open the store page and tap **Install**. Return to your feed and [connect](#connect-it-to-your-adhx).
- **Chrome**. Tap **Install from Chrome** or open Chrome's menu and look for **Install app**. Share a post from another app and look for **ADHX**. Check the audience and confirm the save. This uses your browser account. A shortcut icon alone may not register a share target. If it doesn't appear, paste a link in the feed.

### Optional APK download

For manual Android installs, use Android 8.0 or later and a release from a source you trust.

1. Open [the latest ADHX release](https://github.com/itsmemeworks/adhx/releases/latest) and look under **Assets** for a signed `adhx-<version>.apk`. The `.sha256` file is a checksum. Compare it with `sha256sum adhx-<version>.apk` on a computer.
2. If you trust this download, open it. If needed, allow installation from that browser for this install and turn that permission off again afterwards. Leave Play Protect on. Stop if it warns you about the app.
3. Tap **Install**, then [connect](#connect-it-to-your-adhx). Use the same distribution channel for updates. Copies signed by different developers cannot update each other.

## iPhone

- **App Store**. If your host offers a listing, tap **Get**, then [connect](#connect-it-to-your-adhx).
- **TestFlight**. Follow the steps below.
- **Shortcut**. If you see **Add the iPhone shortcut**, review the destination, tap **Add Shortcut** and choose **Share → Save to ADHX** from a post. Check the audience and confirm the save in your browser. Adding a website to your Home Screen alone doesn't put ADHX in the iPhone share menu.

### TestFlight

1. Tap **Get it on TestFlight**. If Apple asks, install [TestFlight](https://apps.apple.com/app/testflight/id899247664) first, then return to the ADHX link.
2. Accept the beta and tap **Install**.
3. Return to **Settings → Phone app** in Safari. Tap **Open the ADHX app**, then **Connect this phone** in ADHX. Confirm your name in Safari.

Updates arrive in TestFlight. [Apple limits a test build to 90 days](https://developer.apple.com/testflight/). If it expires, open the feed in your browser and ask your host for a newer build.

Hosts can follow [releasing](releasing.md#iphone-app-on-testflight) and [phone installation](self-hosting.md#phone-installation). The manual alternatives below are for people who want to manage their own installation.

### iPhone in the EU

In the EU, Apple lets you install apps from other app marketplaces. The app
still has to be checked ("notarized") by Apple, so it installs like any other
app: no weekly refresh, no computer, and the share card works. We use
[AltStore PAL](https://altstore.io), a free marketplace that any developer can
publish to. It works the same way in Japan and Brazil.

You need:

- an Apple Account set to an EU country, and to be in the EU (if you're away
  for long, about 30 days, apps keep working but stop updating),
- the latest iOS (17.4 or newer at the very least).

Steps:

1. In Safari, open [altstore.io/download](https://altstore.io/download) and tap
   the button to install AltStore PAL.
2. iOS explains what installing a marketplace means. Read it, tap **Allow**,
   and follow the steps on screen
   ([Apple's guide](https://support.apple.com/117767)).
3. Open AltStore PAL, go to **Sources**, tap **+** and paste the ADHX source
   address your ADHX's owner gives you.
4. Find **ADHX Share** and tap to install it. iOS shows a sheet with the app's
   name and developer, as checked by Apple. Confirm it.
5. Open ADHX Share and [connect it](#connect-it-to-your-adhx).

Updates arrive in AltStore PAL like they would in the App Store.

<a id="owner-eu"></a>

**Owner, once.** There is no ADHX source to add yet; someone with a paid
developer account has to publish one. It costs the membership (US$99 a year)
and nothing else for a free app:

1. Join the [Apple Developer Program](https://developer.apple.com/programs/)
   and accept the latest agreement. Since 1 October 2026 the EU terms are part
   of it (Attachment 14).
2. Make the app record and App Group as for TestFlight
   ([steps](releasing.md#once-in-apples-portals)).
3. [Register with AltStore PAL](https://faq.altstore.io/developers/distribute-with-altstore-pal):
   send your developer ID (App Store Connect → Edit Profile) to its API, then
   in App Store Connect → Users and Access → Integrations → **Marketplace**, add
   the token it gives you, pick ADHX Share and choose to send notifications.
4. Set the app's review type to **Notarization** and submit each version. This
   checks that the app works and isn't malware; it isn't full App Store review.
5. Download the notarized package (the "ADP") and host it untouched, then
   publish a [source](https://faq.altstore.io/developers/make-a-source): a small
   JSON file with the app's details and its `marketplaceID`. GitHub Releases
   works for the files.

Apple charges a 5% commission only on sales
([Apple](https://developer.apple.com/support/alternative-app-marketplace-in-the-eu/)),
and ADHX sells nothing. Apple can withdraw notarization, as with any app.

Why not Apple's **Web Distribution** (installing straight from a website)? It's
real, but only for developers who show financial standing: a nonprofit fee
waiver, a credit score, a stock listing, venture funding, a US$1,000,000 letter
of credit, an audited account, or two years' membership plus an app with a
million installs a year
([Apple](https://developer.apple.com/support/web-distribution-eu/)). A
self-hosted open-source app usually has none of these. AltStore PAL asks for
none of them.

### iPhone everywhere else

Outside the EU (and Japan and Brazil), Apple doesn't allow app marketplaces.
What still works anywhere: installing an app you signed yourself, with your
own Apple Account. [SideStore](https://sidestore.io) does that for you.

**Why SideStore:**

- It's free and open source, and your free Apple Account is enough.
- You need a computer once. After that it re-signs the app on the phone, over
  Wi-Fi, before the 7 days Apple allows run out.
- It keeps the share card: tell it to keep the app's extension (below).

What we didn't pick, and why:

| Option                                            | Why not first                                                                                                    |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [AltStore Classic](https://altstore.io)           | Same free account and limits, but refreshing every week needs AltServer running on a computer on the same Wi-Fi. |
| Paid signing services                             | A stranger's certificate, shared by thousands. Apple revokes them often and every app stops at once.             |
| [TestFlight](#testflight)                         | The easiest of all, but only once your ADHX's owner pays for a developer account and sets it up.                 |
| Xcode ([iPhone app guide](../apps/ios/README.md)) | Works, but you build it yourself and redo it every 7 days with a free account.                                   |

**What a free Apple Account allows** (Apple's limits, not ours):

- 3 sideloaded apps at once, SideStore included. ADHX Share is one more.
- 10 app IDs a week. ADHX Share uses two: the app and its share card.
- Apps stop opening after 7 days unless they're refreshed. SideStore refreshes
  them; keep LocalDevVPN able to connect.

A paid developer account lifts the 3-app limit and lasts a year
([SideStore FAQ](https://docs.sidestore.io/docs/faq)).

#### 1. Install SideStore (once, about 15 minutes)

You need iOS 15 or newer, Wi-Fi, and a Mac, Windows or Linux computer just for
this part. SideStore's own [install guide](https://docs.sidestore.io/docs/installation/prerequisites)
has pictures.

1. On the phone, install **LocalDevVPN** from the App Store.
2. On the computer, get [iloader](https://iloader.app) and open it.
3. Plug the phone in with a cable. Tap **Trust** on the phone and type your
   passcode.
4. In iloader, sign in with your Apple Account, pick your phone and click
   **Install SideStore (Stable)**.
5. On the phone, open Settings → General → **VPN & Device Management**, tap
   your Apple Account under Developer App, then **Trust**.
6. Settings → Privacy & Security → **Developer Mode**, turn it on. The phone
   restarts.
7. Open LocalDevVPN and tap **Connect**.
8. Open SideStore and sign in with the same Apple Account. In **My Apps**, tap
   the **7 DAYS** button beside SideStore to refresh it once.

#### 2. Get the ADHX Share file

1. On the phone, open the
   [latest release](https://github.com/itsmemeworks/adhx/releases/latest).
2. Under **Assets**, tap `adhx-<version>.ipa` and download it. It lands in
   Files → Downloads.

The file isn't signed for anyone yet. SideStore signs it as yours when it
installs it. The `.sha256` beside it is only for checking.

Releases carry this file from the one after 2.8.2. Before that (or to build
your own changes), anyone with a Mac and Xcode can make it in one command, no
Apple account needed, and AirDrop it to you:

```bash
apps/ios/Config/make-sideload-ipa.sh adhx-share.ipa
```

#### 3. Install ADHX Share

1. Make sure LocalDevVPN is connected.
2. In SideStore, go to **My Apps**, tap **+** and pick `adhx-<version>.ipa`.
3. If SideStore asks about the app's extensions, choose **Keep All**. That's
   the share card. Removing it takes **ADHX** out of the share menu.
4. Open ADHX Share and [connect it](#connect-it-to-your-adhx).

**Every week:** SideStore refreshes in the background when it can. If an app
says it's no longer available, open LocalDevVPN, tap Connect, then open
SideStore → My Apps → **Refresh All**. Your connection and saves stay put.

**Updates:** install the newer `.ipa` the same way. It replaces the old one.

If the share card says "Connect the app first" even though the app is
connected, the app and its card aren't sharing their storage. Refresh in
SideStore, and if it stays, [tell us](https://github.com/itsmemeworks/adhx/issues).

## Connect it to your ADHX

**From your feed**, use the same browser where you joined. Tap **Settings → Phone app → Open the ADHX app** and allow it to open. Tap **Connect this phone** in ADHX. When your browser opens, check the site and your name. Only tap **Continue** if you started this yourself. If the page asks you to join again, check that your default browser and profile are the ones where you can see the feed. Avoid private tabs and chat previews.

Choose **Watch with sound** or **Start muted**. Try **Share → ADHX** from one post. Check whether it says **Just for me** before saving. Your host may need time to fetch the media. You can leave after the save is queued.

**Other ways in**. If you use a direct server, you may also see email and pairing options. A restricted guest link may offer browser approval only.

**With your email** (needs your ADHX to send email):

1. Choose **Sign in with email** if available.
2. Type your ADHX's address, like `adhx.example.com`, and the email you sign in
   with. Tap **Send me a code** (Android: **Email me a code**).
3. Type the 6-digit code from the email (your phone may fill it in), then tap
   **Connect** (Android: **Sign in**). The code works once, for 15 minutes.

**With a pairing code** (works even if your ADHX doesn't send email):

1. On a computer, open your ADHX → **Settings → Phone app → Show the code**. It
   shows a QR code and a code like `ABCD-EFGH`, good once for 10 minutes. An invite may also offer this under **Connect the phone app**.
2. Choose the pairing code option and scan the QR code. Only scan one you requested yourself.
3. No camera? Tap **Type the code instead** (Android: **Type the code**), type
   the address and the code, and tap **Connect**.

If ADHX isn't in the share
menu yet, scroll the row of apps to the end, tap **More** (or **Edit**) and add
it.

## Something wrong?

| What you see                                    | What to do                                                                                                |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Android says "App not installed"                | Check which store or signing key the old copy used. Keep that copy until you have a way to sign in again. |
| "This ADHX doesn't send email"                  | Use the pairing code from Settings → Phone app on the web.                                                |
| Can't connect to an `http://` address           | Plain `http://` only works on your home network. Put your ADHX behind `https://`.                         |
| iPhone app won't open after a week              | SideStore didn't refresh it. Connect LocalDevVPN, then SideStore → My Apps → Refresh All.                 |
| SideStore says you've reached the app limit     | A free account allows 3 sideloaded apps, SideStore included. Remove one you don't use.                    |
| AltStore PAL won't install                      | Check your Apple Account's country is in the EU, you're in the EU, and iOS is up to date.                 |
| Channels and Live say the server needs updating | Your ADHX is older than the app. Update the server.                                                       |

More detail for builders: [iPhone app](../apps/ios/README.md) and
[Android app](../apps/android/README.md).
