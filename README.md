# ADHX

[![CI](https://github.com/itsmemeworks/adhx/actions/workflows/ci.yml/badge.svg)](https://github.com/itsmemeworks/adhx/actions/workflows/ci.yml)
[![Release](https://github.com/itsmemeworks/adhx/actions/workflows/release-please.yml/badge.svg)](https://github.com/itsmemeworks/adhx/actions/workflows/release-please.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-purple.svg)](https://opensource.org/licenses/MIT)
[![Latest release](https://img.shields.io/github/v/release/itsmemeworks/adhx?label=release)](https://github.com/itsmemeworks/adhx/releases/latest)
[![Live demo](https://img.shields.io/badge/demo-demo.adhx.com-ffd23f)](https://demo.adhx.com)

> **Your friends have better taste than the algorithm.**

ADHX is a private social network for your friends and family. One of you runs it; everyone shares the best posts they find on X, Instagram, TikTok, YouTube, Reddit and nine more networks into one feed, picked by people who know you instead of a recommendation engine with quarterly targets.

Each of you saves the good stuff from whatever app you're in. ADHX downloads a real copy of every post, in the best quality the network offers, onto a server you run, and plays it from there. Deleted on X? Still here. Can't remember the caption? Describe it ("the baby arguing with a hamster") and ADHX finds it. Then send the actual video to the group chat, not a link that dies next month.

No ads. No strangers. No engagement metrics. Nobody in a growth meeting deciding what you see. One Docker container, one folder of data, and an invite list for the people you'd actually let in your house.

https://github.com/user-attachments/assets/56130b2a-1e79-4d70-85e9-177de0efdb91

**Look around first:** [demo.adhx.com](https://demo.adhx.com) is a live ADHX where you're Sam and your friends have been busy. Nothing to install, nothing saved.

## Contents

- [What it does](#what-it-does)
- [Supported networks](#supported-networks)
- [How it works](#how-it-works)
- [Run your own](#run-your-own)
- [The admin area](#the-admin-area)
- [Saving posts](#saving-posts)
- [Phone apps](#phone-apps)
- [Search from Claude and other agents](#search-from-claude-and-other-agents)
- [Develop locally](#develop-locally)
- [Documentation map](#documentation-map)
- [Contributing](#contributing)

## What it does

<table>
  <tr>
    <td width="33%"><img src="docs/images/phone-home.jpg" alt="The iPhone app playing a Rickroll on Home. Ben's note, 'you're welcome', floats up in his colour; Ana's face, with +1, sits at the bottom beside the line and '6 of 6'." /></td>
    <td width="33%"><img src="docs/images/phone-react.jpg" alt="The same post with the reaction picker open: six emoji, a 'Say something' box and the line 'Kept on the post. Your people see it when they watch.'" /></td>
    <td width="33%"><img src="docs/images/phone-why.jpg" alt="The 'Why this one' sheet for a photo: Ana sent you this, you watch most of Ana's saves, Ana saved this 2h ago, and buttons to show less or more from Ana." /></td>
  </tr>
  <tr>
    <td>A friend's note floats up as it plays.</td>
    <td>React to any post. Everyone who watches it later sees it float up.</td>
    <td>Every post says why it's in your feed, and you can turn friends up or down.</td>
  </tr>
</table>

- **Home.** What your people saved that you haven't seen yet, full screen, one after another. Every post says why it's there (saved together, sent to you, a friend you watch a lot). Then it stops: "You're all caught up. Go touch grass."
- **Sent to me.** Find a post again by who sent it, what they wrote or words in the post. It stays here after you watch it or swipe past it.
- **Weekly highlights.** Catch up in seven posts or fewer. ADHX mixes friends and topics from the last seven days and starts with things you missed.
- **A real copy of everything.** Every save is downloaded once, at the best quality available (up to 4K), and served by your ADHX. Nothing streams from the networks at watch time, and nothing vanishes when they delete it.
- **Search by what you remember.** Words, what's in the picture, sampled video frames, what's said in a video, and text on screen (that meme's caption, burned-in subtitles). Three open models do it on your own server, free: EmbeddingGemma 2, Whisper and Florence-2. No API key, no cloud bill.
- **Choose who sees a save.** Keep it **Just for me**, send it privately to **One friend** with a message, or share it with **Everyone** on this ADHX. Your private note and tags stay with you. A tap on a shared post’s faces shows who saved it, reacted or watched.
- **Reactions everywhere.** 😂 or "who sent this 💀" on any post. Reactions stay on the post, and **Channels → Reactions** plays everything your people reacted to.
- **Send the file.** Share the actual video to WhatsApp, Messages or another app.
- **Channels.** ADHX groups everyone's saves into rabbit holes and names them, and gives every friend a channel of everything they kept.
- **Right now.** When a few of you save the same kind of thing at once, it goes live. **Tune in** to watch together and see who's watching with you.
- **The original, when you want it.** The network's logo on every post opens who posted it, when, and everything they wrote, with a link back.
- **Invites with a bouncer.** Drop one group link in the chat; each friend picks a name and you let them in. Or send someone their own link and they're straight in. No passwords, no email needed.
- **Phone apps** for iPhone and Android that do all of this, plus share-menu saving from any app.

<details>
<summary>More screenshots</summary>

<p align="center">
  <img src="docs/images/web-new.jpg" alt="The ADHX web app playing New: a video fills the centre with a friend's note, 'making this Sunday', the faces of who saved it, and a column of buttons (react, save, send, download, the network's logo, more). A list of what's up next runs down the left." width="820" />
</p>

| Right now                                                                                                                                                                                  | Channels                                                                                                                                                    | Search                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ![Right now on the web: a live moment called 'Dark' with four posts, the faces of who's saving them, and a forming moment with a 'Tell me when it's live' button](docs/images/web-now.jpg) | ![Channels on the web: channels from everyone, one channel per friend with new counts, and channels made from your own saves](docs/images/web-channels.jpg) | ![Search for 'baby' on the web: the best match is a baby and a talking hamster, with a panel explaining how ADHX found it](docs/images/web-search.jpg) |

| The original post                                                                                                                                             | Send the real file                                                                                                                                                                                                     | Landscape                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| ![The original-post sheet on the web: Pinterest, posted 18 October 2026, the post's full text, Open on Pinterest and Copy link](docs/images/web-original.jpg) | ![The phone's send sheet: sending the video itself (720p, 911 KB), Send via WhatsApp, Copy, Files, Save to Photos or More, or straight to Jo, Ben, Ana or Mum; Jo and Ana already have it](docs/images/phone-send.jpg) | ![The phone turned sideways: just the video, whole, with nothing on top](docs/images/phone-landscape.jpg) |

</details>

Screenshots use the sample friends from the [design parity harness](e2e/parity/README.md) (Pete, Ana, Ben, Mum and Jo), not anyone's real saves.

## Supported networks

| Network    | What ADHX keeps                          | Good to know                                                                    |
| ---------- | ---------------------------------------- | ------------------------------------------------------------------------------- |
| X          | Video (up to 4K), photos, text, Articles | Bookmarks can sync automatically                                                |
| Instagram  | Reels, photos and carousels              | Instagram sometimes asks servers to log in; ADHX falls back to public mirrors   |
| TikTok     | Video                                    | Photo posts keep their cover picture                                            |
| YouTube    | Video, Shorts                            | 4K is kept when the upload has it                                               |
| Facebook   | Videos and Reels                         |                                                                                 |
| Reddit     | Video with sound, pictures, text         | Reddit blocks servers from its own pages; ADHX finds the video through vxreddit |
| LinkedIn   | Video and pictures from public posts     |                                                                                 |
| Vimeo      | Video                                    | Videos protected with DRM can't be kept; ADHX keeps their picture and link      |
| SoundCloud | The track and its artwork                | Plays in the same player, artwork on screen                                     |
| Pinterest  | Video Pins and picture Pins              |                                                                                 |
| Twitch     | Clips                                    |                                                                                 |
| Threads    | Text and the post's picture              | Threads only shares a preview-sized picture without logging in                  |
| Imgur      | Images and albums                        | Imgur blocks the UK; a server there can't keep Imgur posts                      |
| Bluesky    | Video and pictures                       |                                                                                 |

Downloads run through [yt-dlp](https://github.com/yt-dlp/yt-dlp), plus each network's public link-preview data for picture posts. ADHX never asks for your passwords on any of these networks. Posts that are private, blocked or protected by DRM can't be kept. When a network changes something, saving from it can break until yt-dlp catches up; copies you already kept are safe.

## How it works

```mermaid
flowchart LR
  subgraph You and your people
    phone["Phone apps<br/>(iPhone, Android)"]
    web["Web app"]
    ext["Browser extension"]
  end
  subgraph Your server
    app["ADHX<br/>(Next.js + SQLite)"]
    keep["Keeper<br/>(yt-dlp, ffmpeg)"]
    learn["Understanding<br/>(local models)"]
    media[("Kept media<br/>and database")]
  end
  mac["Optional Mac helper"]
  nets["X, Instagram, TikTok,<br/>YouTube and 10 more"]

  phone -- "save a link" --> app
  web --> app
  ext --> app
  app --> keep
  keep -- "download once" --> nets
  keep --> media
  media --> learn
  learn -- "words, pictures,<br/>speech, text on screen" --> media
  mac -. "heavy lifting,<br/>if you have one" .-> app
  app -- "play, search, react" --> phone
  app --> web
```

In words: you save a link from your phone, the web or the extension. Your server downloads the post once, keeps the file, and works out what's in it (words, pictures, speech, text on screen) so search can find it later. Everything you watch is played from your server. A spare Apple Silicon Mac can take the processing off a small NAS. [ARCHITECTURE.md](ARCHITECTURE.md) has the full picture.

## Run your own

ADHX isn't a hosted service: you run it. Any machine with Docker will do, amd64 or arm64, no GPU needed. 4 GB of memory is comfortable (about 2 GB with speech and text on screen switched off), and 1,000 mixed saves come to roughly 10–30 GB of disk.

### Try it in a minute

```bash
docker run -d --name adhx -p 3000:3000 -v adhx:/data ghcr.io/itsmemeworks/adhx
docker logs adhx | grep setup
```

Open the private setup link from the log, add your email and pick your name. You're the owner. ADHX makes its own secret and remembers the address used for setup. The first start also downloads the search models (about 800 MB) in the background.

**Invite your friends.** First check that a friend can reach the intended HTTPS address. Choose **Admin → Invites → Make a group link → Copy message**. Each friend opens the link in Safari or Chrome, chooses a name and taps **Join**. Confirm their name in the chat before you choose **Let them in**. They can open the feed straight away, without installing the phone app.

**Give them a personal welcome.** Pick up to three of your shared videos and write a message on each. Do this when making a one-person invite or when approving a friend from a group link. The clips lead their first visit in the order you chose. Only the person who gets in sees the messages.

People who join a group link start with **Just for me**. Choose **One friend** to send the post without adding your save to the group feed. Choose **Everyone** to share your save and note with current and future members. For one trusted recipient, **Invite one person** lets whoever claims the link in immediately. New saves from that account are shared by default. Each member can change their default under **Settings → You**. This leaves earlier saves unchanged.

Open **Sent to me** or **Weekly highlights** from the Home menu on a phone or from Channels on the web. To withdraw a private send, open the saved post’s send sheet and choose its recipient again. Removing access can’t recall an exported file or a copy someone saved independently. [How sharing works](PRIVACY.md#sends).

Group links expire after seven days or 25 requests. [Choose how friends reach your server](docs/self-hosting.md#sharing-without-a-vpn) before publishing anything. A private server can use a separate, access-controlled address for web invitations.

**Rather have an AI do it?** Every guide here is written by hand, but you don't have to read them. Point your favourite coding agent (Claude Code, Codex, Cursor, Gemini CLI …) at this repository and ask it to set ADHX up on your server. [`AGENTS.md`](AGENTS.md), [`CLAUDE.md`](CLAUDE.md) and the deploy recipes tell it everything it needs, from the installer to the Mac helper.

### One click, wherever you host

**Any Linux server.** One command installs Docker if it's missing, keeps ADHX in `/opt/adhx` and prints the link that makes you the owner ([what it does](deploy/install.sh)):

```bash
curl -fsSL https://raw.githubusercontent.com/itsmemeworks/adhx/main/deploy/install.sh | sudo sh
```

Have a domain? Put `ADHX_DOMAIN=adhx.example.com` after `sudo` and it sets up HTTPS too. Run the command again to update.

**A cloud platform:**

<p>
<a href="https://render.com/deploy?repo=https://github.com/itsmemeworks/adhx"><img alt="Deploy to Render" src="https://render.com/images/deploy-to-render-button.svg" height="28"></a>
<a href="deploy/railway/README.md"><img alt="Railway" src="https://img.shields.io/badge/Railway-0B0D0E?style=for-the-badge&logo=railway&logoColor=white" height="28"></a>
<a href="deploy/README.md#flyio"><img alt="Fly.io" src="https://img.shields.io/badge/Fly.io-24175B?style=for-the-badge&logo=flydotio&logoColor=white" height="28"></a>
<a href="deploy/README.md#zeabur"><img alt="Zeabur" src="https://img.shields.io/badge/Zeabur-2D2D2D?style=for-the-badge" height="28"></a>
</p>

**A new cloud server.** Paste [`deploy/cloud-init.yaml`](deploy/cloud-init.yaml) into **User data** when you create it:

<p>
<a href="deploy/README.md#a-new-cloud-server"><img alt="Hetzner" src="https://img.shields.io/badge/Hetzner-D50C2D?style=for-the-badge&logo=hetzner&logoColor=white" height="28"></a>
<a href="deploy/README.md#a-new-cloud-server"><img alt="DigitalOcean" src="https://img.shields.io/badge/DigitalOcean-0080FF?style=for-the-badge&logo=digitalocean&logoColor=white" height="28"></a>
<a href="deploy/README.md#a-new-cloud-server"><img alt="Vultr" src="https://img.shields.io/badge/Vultr-007BFC?style=for-the-badge&logo=vultr&logoColor=white" height="28"></a>
<a href="deploy/README.md#a-new-cloud-server"><img alt="Akamai (Linode)" src="https://img.shields.io/badge/Akamai_%28Linode%29-0096D6?style=for-the-badge&logo=akamai&logoColor=white" height="28"></a>
</p>

**A home server or NAS:**

<p>
<a href="deploy/README.md#portainer"><img alt="Portainer" src="https://img.shields.io/badge/Portainer-13BEF9?style=for-the-badge&logo=portainer&logoColor=white" height="28"></a>
<a href="deploy/README.md#caprover"><img alt="CapRover" src="https://img.shields.io/badge/CapRover-ED5B26?style=for-the-badge&logo=caprover&logoColor=white" height="28"></a>
<a href="deploy/README.md#dokploy-coolify-casaos-synology-and-truenas"><img alt="Coolify" src="https://img.shields.io/badge/Coolify-6B16ED?style=for-the-badge&logo=coolify&logoColor=white" height="28"></a>
<a href="deploy/README.md#dokploy-coolify-casaos-synology-and-truenas"><img alt="Dokploy" src="https://img.shields.io/badge/Dokploy-2D2D2D?style=for-the-badge" height="28"></a>
<a href="deploy/README.md#dokploy-coolify-casaos-synology-and-truenas"><img alt="CasaOS" src="https://img.shields.io/badge/CasaOS-2D2D2D?style=for-the-badge" height="28"></a>
<a href="deploy/README.md#dokploy-coolify-casaos-synology-and-truenas"><img alt="Synology" src="https://img.shields.io/badge/Synology-B5B5B6?style=for-the-badge&logo=synology&logoColor=black" height="28"></a>
<a href="deploy/README.md#dokploy-coolify-casaos-synology-and-truenas"><img alt="TrueNAS" src="https://img.shields.io/badge/TrueNAS-0095D5?style=for-the-badge&logo=truenas&logoColor=white" height="28"></a>
<a href="deploy/README.md#unraid"><img alt="Unraid" src="https://img.shields.io/badge/Unraid-F15A2C?style=for-the-badge&logo=unraid&logoColor=white" height="28"></a>
<a href="deploy/README.md#umbrel"><img alt="Umbrel" src="https://img.shields.io/badge/Umbrel-5351FB?style=for-the-badge&logo=umbrel&logoColor=white" height="28"></a>
<a href="deploy/README.md#ugreen-nas"><img alt="UGREEN NAS" src="https://img.shields.io/badge/UGREEN_NAS-2D2D2D?style=for-the-badge" height="28"></a>
<a href="deploy/README.md#your-own-compose-with-caddy-for-https"><img alt="Compose + Caddy" src="https://img.shields.io/badge/Compose_%2B_Caddy-1F88C0?style=for-the-badge&logo=caddy&logoColor=white" height="28"></a>
</p>

Every logo opens that host's steps in [`deploy/`](deploy/README.md).

Wherever it runs, the first screen asks for a setup code. It's in the server log, or in the host's dashboard when the template made one (`SETUP_CODE`). That way, reaching a fresh server first isn't enough to take it over.

Sign-in has no passwords. Until you set up [email](docs/self-hosting.md#sign-in-links), sign-in links wait on the admin page for you to pass on; invite links need no email at all.

### From source

```bash
git clone https://github.com/itsmemeworks/adhx && cd adhx
cp .env.example .env
docker build -t adhx:local .
echo "ADHX_IMAGE=adhx:local" >> .env
docker compose up -d
docker compose logs adhx | grep setup
```

This [`docker-compose.yml`](docker-compose.yml) listens on `127.0.0.1:3000` (`ADHX_PORT` changes it), for your usual reverse proxy to put HTTPS in front. Everything lives in one volume at `/data`: the database, the search models, every kept file and the secret ADHX made for itself. Migrations run on start. To run a published image instead, pin `ADHX_IMAGE=ghcr.io/itsmemeworks/adhx@sha256:<digest>` from a [release](https://github.com/itsmemeworks/adhx/releases).

Where next:

| If you want to…                                                                                                | Read                                                                             |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Set up sign-in emails, decide who can join, see every setting, size your disk, or understand the search models | [Running your own ADHX](docs/self-hosting.md)                                    |
| Run it on a NAS or Docker host: storage, permissions, resource limits, HTTPS, backups                          | [Docker host and NAS guide](deploy/nas/README.md)                                |
| Use UGREEN's Docker interface                                                                                  | [UGOS Pro walkthrough](deploy/nas/ugreen.md)                                     |
| Move video understanding and conversion to an Apple Silicon Mac                                                | [Mac helper](deploy/mac/README.md) and [how it works](docs/remote-processing.md) |
| Know what's in a release and how images, the Android APK and TestFlight builds are made                        | [Build and release flow](docs/releasing.md)                                      |
| Understand database indexes, query performance and growth limits                                               | [Database performance](docs/database-performance.md)                             |
| Know exactly what your server stores and who can see it                                                        | [Privacy](PRIVACY.md)                                                            |

Anyone who can reach the server and knows a shared post's address can open its preview and kept files. The email allowlist controls account creation. Keep your server on a private network or put an access check in front of every public route, including media.

A new ADHX stays out of search engines: robots.txt turns crawlers away, the sitemap is empty and every page says `noindex`. Shared links still open, and still unfold into a card in chats. To be found, the owner turns on **Show up in search engines** in Admin → System → Settings (`PUBLIC_PAGES=on`). A server that already had a public channel before this switch existed keeps being listed after the upgrade, and shows the switch On.

## The admin area

The first person to set ADHX up is its admin, and **Admin** (in Settings, or `/admin`) is where you run the place. Admin is attached to the account, never to a username, and you can make other people admins from **People**.

| Section        | What it's for                                                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Overview**   | Saves, people and disk at a glance.                                                                                                                                                                                |
| **People**     | Who's here, who's waiting to join (let them in or decline), their phones, and who's an admin.                                                                                                                      |
| **Posts**      | Everything kept on the server, by network and kind.                                                                                                                                                                |
| **Channels**   | What your people made and watched together.                                                                                                                                                                        |
| **Live**       | Moments as they form, and how many tuned in.                                                                                                                                                                       |
| **Analytics**  | How ADHX gets used, as counts only: never what anyone searched or watched.                                                                                                                                         |
| **Processing** | What's downloading, converting and being understood right now. Pause new work, retry what failed, or keep a post as a link.                                                                                        |
| **System**     | Whether it's all working, and how it's set up. See below.                                                                                                                                                          |
| **Moderation** | Hide a post from every public page, clear a note, or keep someone out. Every admin action is logged here.                                                                                                          |
| **Invites**    | Make and revoke invite links (one per person, or one group link for a whole chat, where you approve each joiner), choose who may invite, and, until email is set up, pass on the sign-in links waiting for people. |

**System** answers "is it actually working?" in one place:

- **A map of your setup.** It shows this server (say, your UGREEN NAS) with the processes running on it, the optional Mac helper, and the outside services ADHX calls. Each one is lit green, amber or red.
- **Every queue** (keeping copies, converting videos, understanding posts). For each: what's waiting, working and failed, the oldest wait, a backlog line and a per-hour chart of what finished.
- **The Mac helper.** Whether it's connected, what it says it can do, and how many jobs it holds. If it's being turned away, it says why: a wrong token, a server that isn't set up for a helper, or a helper on a different version.
- **What's wrong, and the fix.** Anything that needs you sits right under the status line, in plain words.
- **Services and tools.** Jev, email, FxTwitter, X sync, yt-dlp, Sentry, FFmpeg and the disk: whether each is on, when it last answered, and what kind of failure it last had.
- **Settings you can change on the spot.** The Jev key, email (Resend or SMTP), who may sign up by email (nobody new, by default: invites need no email), the X app keys and how often X syncs, what gets kept (older saves too? how big? stop at how much free disk?), how closely videos are read, speech and text on screen, whether search engines may list your public pages, and a name for your server. No editing the server's settings, no restart. A value saved here beats the server's environment, and one tap goes back to it. Keys are stored encrypted and never shown again. **Test Jev** and **Send me a test email** check them for real.
- **The rest, read-only.** Paths, the processing mode and secrets like the session key are read when ADHX starts, so they're shown with where they come from and changed in the environment.

The page refreshes itself every 15 seconds, and the **System** menu entry shows a count when something is broken.

## Saving posts

- **Phone:** share from any app to **ADHX** with the [phone apps](#phone-apps).
- **Web:** paste a link anywhere in ADHX, or press **Paste**.
- **Desktop:** the [browser extension](extension/README.md) adds a toolbar button, a right-click item and `⌘⇧A` / `Ctrl+Shift+A`.
- **iPhone without the app.** Paste a link, or use the [optional Shortcut](docs/install-phone-apps.md#iphone).
- **Anywhere:** put your address in front of a link, as in `https://adhx.example.com/https://www.youtube.com/watch?v=…`.
- **X bookmarks:** connect X once in Settings and new bookmarks arrive about every hour ([setup](docs/self-hosting.md#x-bookmark-sync-optional)).

Short share links (`pin.it`, Reddit's `/s/` links, `on.soundcloud.com`, `youtu.be`, TikTok's `vm.` links) work too.

## Phone apps

Open your invitation in Safari or Chrome. Once you can see the feed you can watch, search, react and paste a link. Your friends can try ADHX before installing anything.

To get **Share → ADHX** in other apps, tap **Add ADHX to Share** in the feed or open **Settings → Phone app**.

1. Install the option your host offers. On iPhone look for TestFlight or the App Store. On Android look for Google Play or **Install from Chrome**. Store links appear only when configured.
2. For the native app, return to that browser and tap **Open the ADHX app**. In ADHX, tap **Connect this phone**. Confirm your name in the browser where you joined.
3. Pick **Watch with sound** or **Start muted**. In another app, share a post to **ADHX**, check who can see it and save. In ADHX you can send the video file to another app.

[Install the phone apps](docs/install-phone-apps.md) covers the web share target on Android, an optional iPhone Shortcut, manual downloads, email and pairing codes. [Server setup](docs/self-hosting.md#phone-installation) explains which links to offer. A separate invitation gateway must support phone access explicitly.

Code and API details are in the [iPhone guide](apps/ios/README.md), [Android guide](apps/android/README.md) and [phone app spec](docs/specs/phone-app.md).

## Search from Claude and other agents

ADHX ships an [Agent Skill](https://agentskills.io) that searches your saves by meaning, pictures and videos included, and can read any X post as clean JSON.

1. In ADHX, open **Settings → Search from Claude** and make a key.
2. Set `ADHX_API_KEY` to it and `ADHX_URL` to your server's address where your agent runs.
3. Install the skill:

   ```bash
   # Claude Code
   /plugin marketplace add itsmemeworks/adhx
   /plugin install adhx

   # Other skills-compatible agents (Cursor, Gemini CLI, Codex, Copilot …)
   SKILLS_DIR="$HOME/.cursor/skills" # change this for your agent
   mkdir -p "$SKILLS_DIR/adhx" && curl -sL \
     https://raw.githubusercontent.com/itsmemeworks/adhx/main/skills/adhx/SKILL.md \
     -o "$SKILLS_DIR/adhx/SKILL.md"
   ```

Then ask something like "find my saved videos with a frog in them". Keys only read their owner's saves, and you can remove them at any time. Agents that read the web can also start from [`/llms.txt`](public/llms.txt).

## Develop locally

You need Node.js 26 (22.22.1 or newer works), Git 2.32 or newer, and the pnpm version pinned in `package.json`.

```bash
git clone https://github.com/itsmemeworks/adhx && cd adhx
pnpm install
cp .env.example .env        # then set SESSION_SECRET to: openssl rand -base64 32
pnpm db:migrate
pnpm dev                    # http://localhost:3001
```

With no email set up, sign-in links are printed in the terminal. To try downloads, install [yt-dlp](https://github.com/yt-dlp/yt-dlp) (`brew install yt-dlp` or `pipx install "yt-dlp[default]"`) and FFmpeg (`brew install ffmpeg` or `apt install ffmpeg`). The first run downloads the search model (about 400 MB) into `data/models/`; `SEMANTIC_SEARCH=off` skips it, and `KEEP_BACKFILL=off` stops it downloading your whole library.

Before you open a pull request:

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm format:check
```

| Command             | What it does                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------- |
| `pnpm test`         | The unit and API test suite (Vitest, a few thousand tests, about a minute)                          |
| `pnpm test:e2e`     | Browser tests with Playwright, against their own server on port 3002 (`pnpm test:e2e:install` once) |
| `pnpm parity:serve` | A server full of sample friends and posts, for screenshots and the phone apps                       |
| `pnpm site:dev`     | The adhx.com product site, which is a separate app in [`site/`](site/)                              |
| `pnpm site:og`      | Redraw the site's share picture while `pnpm site:dev` runs                                          |
| `pnpm email:dev`    | Preview the sign-in emails                                                                          |

## Documentation map

| Doc                                                  | For                                                            |
| ---------------------------------------------------- | -------------------------------------------------------------- |
| [docs/README.md](docs/README.md)                     | Every other doc, sorted by what you're trying to do            |
| [ARCHITECTURE.md](ARCHITECTURE.md)                   | How the pieces fit together, with diagrams                     |
| [Install the phone apps](docs/install-phone-apps.md) | Android, and iPhone in and outside the EU, step by step        |
| [Live updates and presence](docs/realtime.md)        | Streaming, reconnect recovery, packages and polling boundaries |
| [CONTRIBUTING.md](CONTRIBUTING.md)                   | Setting up, testing, and getting a pull request merged         |
| [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md)    | Coding agents: read these first                                |
| [PRIVACY.md](PRIVACY.md)                             | What your server stores and who can see it                     |
| [SECURITY.md](SECURITY.md)                           | How to report a vulnerability privately                        |

## Use it kindly

ADHX is for keeping posts for yourself and the people you share your server with. It isn't a way to republish other people's work. ADHX keeps the creator's name on every post; please keep it there. Each network has its own terms about downloading.

## Contributing

Issues and pull requests are welcome, from typo fixes to new networks. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Found a security problem? Report it privately as [SECURITY.md](SECURITY.md) describes, not in a public issue.

The product site at [adhx.com](https://adhx.com) is built from [`site/`](site/) and published by hand; your own ADHX doesn't serve it.

## License

[MIT](LICENSE). Do good things with it.
