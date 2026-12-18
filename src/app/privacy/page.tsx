import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { NxHeader } from '@/components/next/channels/ChannelParts'

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'What ADHX stores, who sees it, what is public, and what is never exposed.',
}

/** Privacy, in the new design. The canonical copy is PRIVACY.md in the repo; keep them in step. */
export default function PrivacyPage() {
  return (
    <div className="min-h-dvh bg-nx-bg font-nx-sans text-nx-cream">
      <NxHeader current={null} />
      <article className="mx-auto flex max-w-[720px] flex-col gap-4 px-5 pb-20 pt-6 text-[17px] leading-[1.65] text-nx-ink/80 md:pt-10">
        <h1 className="m-0 font-nx-serif text-[52px] font-normal leading-none text-nx-ink md:text-[64px]">
          Privacy
        </h1>
        <p className="m-0">
          Whoever runs this ADHX is the data controller for it. Every ADHX stores the same kinds of
          rows, on its own server.
        </p>
        <p className="m-0 text-[14px] text-nx-ink/55">
          <span>Last updated 18 December 2026. The canonical copy is </span>
          <a
            href="https://github.com/itsmemeworks/adhx/blob/main/PRIVACY.md"
            className="text-nx-ink underline underline-offset-2"
          >
            PRIVACY.md
          </a>
          <span> in the repo.</span>
        </p>

        <Section title="Short version">
          <ul className="m-0 flex list-disc flex-col gap-2 pl-5">
            <li>
              Named to friends, never to strangers. A member is anyone who can sign in here
              (approved and not banned). When you share a save, members see the post, your name,
              picture, when you saved it and your note.
            </li>
            <li>
              New accounts created through group links start with “Just for me”. One-person
              invitations start with shared saves. Change the default in Settings → You. This leaves
              earlier saves as they were.
            </li>
            <li>
              “Just for me” keeps a save out of everyone else’s feed, channels, search, Right now
              and counts, and its kept files are yours alone. One exception: admins’ counts include
              it.
            </li>
            <li>
              People who aren’t signed in see posts and counts, never who saved them. Right now,
              previews, public channels and the sitemap do show which posts people here shared.
            </li>
            <li>
              Kept media files of shared posts are not behind sign-in. Anyone who can reach this
              server and knows a post’s network and ID can fetch them. A post only saved “Just for
              me” is served to its owner alone.
            </li>
            <li>
              Your archive, tags (until you make a channel public), what you’ve watched, Show more
              or less, bells and alerts are yours alone. A send is seen by you and the person you
              sent it to.
            </li>
            <li>No ads, no advertising pixels, nothing sold.</li>
          </ul>
        </Section>

        <Section title="Account and saves">
          You join with an invite link or a one-time email link. Your account stores a username, an
          optional display name and picture, your email if you use one, the invite you joined with,
          an X identity if you connect X (its tokens encrypted at rest) and a signed httpOnly
          session cookie (30 days). Sign-in links are stored as a hash; when the server holds them
          for an admin to pass on, admins can see the link and the email it was asked for, and
          admins’ own links (or any before there is an admin) are also printed in the server’s log.
          The phone app can sign in with a 6-digit emailed code instead: sent only to an address
          that already has an account, by email only, stored as a keyed hash, good once for 15
          minutes and used up by five wrong tries; spending it adds a phone key to your account. An
          uploaded picture is re-made as a 512-pixel JPEG without its photo metadata, shown only to
          members, and deleted when you change it or delete your account. Saves, notes, tags,
          archive and preferences are keyed by your account. A “Just for me” save writes no public
          pulse, and making a save private removes its earlier ones. “Just for me by default” covers
          every new save: the web, the phone apps, X bookmark sync and Keep this channel. If X is
          connected, we check it for new bookmarks about every hour.
        </Section>

        <Section title="Notes, sends and what you watch">
          A note on a save (140 characters, text only) is shown to members next to your face, and on
          a “Just for me” save only to you; it is never shown signed out, copied to anyone else or
          sent to an outside service. Admins can clear notes. A send stores who sent what to whom,
          the note and when it was seen, and only the two of you see it; while choosing, the sender
          sees who already has a shared save of the post, never a “Just for me” one. What you’ve
          watched is stored so New can leave it out and say whose saves you watch most; nobody else
          sees it, and it is deleted after 180 days. To avoid counting retries twice, the server
          also keeps your account ID, a random request ID and a hash of the counts until you clear
          your data or delete your account. These receipts contain no post IDs or timestamps and are
          never public. Show more and Show less are your preferences and only you see them.
        </Section>

        <Section title="Reactions">
          Members can react to any post with one of six emoji or up to 40 characters. Each reaction
          is kept with the post (who, which post, what, when) and shown, with your name and face,
          only to signed-in members who can see the post: anyone’s shared save of it, or their own
          save. A post saved only “Just for me” keeps its reactions to its owner. Signed out,
          reactions and their counts are never shown; a banned member’s reactions never are, and a
          post an admin hid shows none. You can delete your own; they go when you clear your data or
          delete your account. The Reactions row on Channels lists posts with reactions under the
          same rule, with the newest reaction’s name and face. The admin area shows only how many
          each member sends per day, by kind.
        </Section>

        <Section title="Right now and watching together">
          Right now groups recent shared saves into moments in the server’s memory; “Just for me”
          saves are never counted or named, not even to you. Members see who is saving a moment and
          who is watching, and can react; who is watching is never stored. A reaction sent while
          watching reaches the members watching that moment at once and is kept on its post like any
          other. Signed out, moments show counts only. “Tell me when it’s live” stores your bell and
          the alert it fires (listed for 24 hours), for you alone.
        </Section>

        <Section title="Kept media and phones">
          Each saved post’s files are downloaded once and kept on this server. A shared post’s files
          play without sign-in for anyone who can reach the server and knows the post’s network and
          ID. Browsers must recheck access before reusing cached media; shared proxies cannot cache
          it. New media URLs bypass previous seven-day cache entries, but a downloaded copy cannot
          be recalled. Those IDs are not secret, and invites restrict accounts, not playback:
          private access needs a private network. A post only saved “Just for me” is served only to
          the people who saved it, never cached, and to anyone else looks like a post nobody saved;
          why a file is missing is only told to members. Hidden posts are not served. Quoted files
          follow a live parent save’s access in the same account. Files with no remaining save or
          quote parent are inaccessible immediately and go from disk within about an hour. Pairing
          codes and phone keys are stored only as hashes; a phone key acts as you in the phone app
          until you remove it in Settings. Access keys for searching from Claude can only search
          your own saves.
        </Section>

        <Section title="Search by meaning">
          Each post’s words, pictures, video frames, speech and on-screen text are turned into
          numbers and words by models on this server, or on the operator’s own Mac helper, which
          gets the post’s words and kept files but never who saved anything, notes or tags. Signed
          in, “Everyone’s saves” covers what members shared and names who saved each post; “Just for
          me” saves are left out except your own. “Made for you” channels are private to you. With
          optional refinement, your search text and the public words of the top results go to
          TypeSafe (Jev) to reorder them, and public words from small samples of posts are used to
          name channels and moments. Separately enabled image-aware channels can send up to eight
          small retained public-post thumbnails and their public source captions to TypeSafe for
          generated channel names, borderline membership, repeat spacing and covers. A refinement
          key alone enables no image uploads; private-only, quoted, hidden and banned-saver posts
          are excluded. Transcripts, text read off pictures, savers, notes, tags and account details
          are never sent. Image-curation decisions expire after seven days; clearing data or
          deleting your account removes your private channel jobs. Search data made from a post is
          deleted when the last person removes it.
        </Section>

        <Section title="Public pages and logs">
          Previews, Right now, Tune in, public channels, curator and author pages, the sitemap and
          public JSON work without an account and never name savers. Once you have a public channel,
          your username, display name, picture and join date are public on your curator page. Three
          older logs remain: an anonymous post pulse (30 days, on the signed-out home page without
          account ids), public-channel views (90 days of detail) and product analytics (90 days,
          totals for admins only). Removing a save removes its “saved” pulse. Captions and
          thumbnails are resolved on the server; your browser cannot invent what appears there.
        </Section>

        <Section title="Admins">
          Admins can invite, approve or decline join requests, see sign-in links held for them, hide
          posts, clear notes, keep someone out, remove a phone, make or remove admins and pause or
          retry processing; every admin action is logged. They see each member’s name and picture,
          role, when they joined, who invited them, when they were last seen (updated at most every
          5 minutes) and how many saves (and how many are “Just for me”), notes, sends, reactions,
          channels and phones they have, with each phone’s kind and the last four characters of its
          key; never an email address. They see posts with a shared save and who saved them; a “Just
          for me” save is only ever a count, never the post. Everything else is counts: opens and
          from which kind of device, plays and finishes, searches (by meaning or by words, and
          whether they found something; what you searched for is never stored), sends, shares,
          reactions per day and kind (no admin page shows the reactions), how many posts each member
          watched (never which), and a log of live moments with no account ids.
        </Section>

        <Section title="Third parties">
          Depending on the operator’s settings: the networks posts come from (through yt-dlp, public
          preview data and public mirrors), X for optional bookmark sync, SMTP or Resend for email,
          TypeSafe for optional refinement and naming, Sentry for optional error reporting
          (pseudonymised), and the chosen hosting provider. Hugging Face sees the model download
          request, not your saves. No advertising pixels.
        </Section>

        <Section title="Clearing and deleting">
          Clear data deletes your saves, notes, tags, archive, preferences, viewing history, sends,
          bells and alerts, reactions and reaction counts, X sync history, queued phone shares, Made
          for you channels and your “saved” pulses, and keeps your account, keys and invites. Delete
          account also removes your account, sign-in methods, tokens, keys, invites, picture,
          last-seen time and public channel statistics; other pulse and analytics rows stay without
          your account id, and the admin log remains. Search data made from a post goes once nobody
          has it saved.
        </Section>

        <Section title="Your choices">
          Watch shared posts, Right now and Tune in without an account. Keep any save just for you
          from its ⋯ menu, or by default. Keep channels private. Archive without a public pulse.
          Turn off a bell. Remove phones and access keys, turn off automatic X sync, disconnect X,
          clear data, or delete the account in Settings.
        </Section>

        <p className="m-0 mt-2">
          <span>Questions about this server: ask whoever runs it. About the software: </span>
          <a href="mailto:security@adhx.com" className="text-nx-ink underline underline-offset-2">
            security@adhx.com
          </a>
          <span>. Vulnerabilities: see </span>
          <a
            href="https://github.com/itsmemeworks/adhx/security"
            className="text-nx-ink underline underline-offset-2"
          >
            SECURITY.md
          </a>
          <span>.</span>
        </p>
      </article>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 flex flex-col gap-3">
      <h2 className="m-0 font-nx-serif text-[30px] font-normal leading-tight text-nx-ink">
        {title}
      </h2>
      <div className="m-0">{children}</div>
    </section>
  )
}
