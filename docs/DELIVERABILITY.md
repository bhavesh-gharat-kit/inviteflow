# Deliverability checklist — do this before the first real send

This platform can send 10,000 emails. Whether those 10,000 emails reach anyone
has almost nothing to do with the platform and almost everything to do with the
items below.

The short version: **a new sending domain that mails 10,000 strangers on day one
gets blocked, and getting unblocked takes weeks.** Everything here exists to
stop that happening.

Work top to bottom. Tick each box with evidence, not with intent.

---

## 1. Authentication: SPF, DKIM, DMARC

Without DKIM, 10,000 messages a day land in spam no matter how good the rest of
this is. Gmail and Yahoo have required authentication from bulk senders since
February 2024; "bulk" starts at about 5,000 messages a day to their users.

- [ ] **SPF** — one TXT record at the sending domain, listing the mail host.
      ```
      v=spf1 include:<whatever the mail host tells you> -all
      ```
      Exactly **one** SPF record. Two records is a permanent error, not a
      merge. `-all` (hard fail) is correct once you are sure the list is
      complete; `~all` while you are checking.

- [ ] **DKIM** — set up at the mail host (cPanel: *Email Deliverability* →
      *Manage* → it generates the record for you), then confirm the public key
      is published and the host is actually signing.

- [ ] **DKIM signs `List-Unsubscribe` and `List-Unsubscribe-Post`.** This app
      sets both headers on every campaign message, and **Gmail checks that they
      are inside the DKIM signature.** Signing is done by the mail host, not by
      this app, so this is a question to ask whoever runs the mail server: *are
      those two headers in the signed-header list?* If they are not, the
      one-click unsubscribe does not count as one, and the whole point of
      building it is lost.

- [ ] **DMARC** — start in monitoring mode and read the reports before
      tightening.
      ```
      v=DMARC1; p=none; rua=mailto:dmarc@kumarinfotech.com; pct=100
      ```
      Move to `p=quarantine` and then `p=reject` once the reports show your own
      mail passing and nothing legitimate failing. Going straight to `p=reject`
      on a domain whose mail flows you have not mapped breaks things quietly.

- [ ] **Alignment.** The `From:` domain must match the DKIM `d=` domain (or the
      SPF domain) for DMARC to pass. In practice: set
      `MAIL_FROM_EMAIL` to an address at the domain you set these records up
      for. If the SMTP account authenticates as `info@batchly.example.com` but
      the `From:` says `info@example.com`, check that DMARC still aligns.

- [ ] **Reverse DNS / PTR** on the sending IP resolves to a name in the sending
      domain. On shared hosting this is the host's problem, but it is worth
      confirming it is not generic.

### How to verify, rather than assume

```bash
dig +short TXT kumarinfotech.com                    # SPF — expect exactly one v=spf1
dig +short TXT default._domainkey.kumarinfotech.com # DKIM (selector varies; cPanel often uses `default`)
dig +short TXT _dmarc.kumarinfotech.com             # DMARC
dig +short MX  kumarinfotech.com
```

Then the end-to-end check, which is the one that counts:

1. Send a test campaign to a Gmail address you own (Settings → test mode, with
   your address in the test addresses).
2. In Gmail: **⋮ → Show original**.
3. Expect `SPF: PASS`, `DKIM: PASS`, `DMARC: PASS`. Anything else, fix it before
   going further.
4. While you are in there, confirm the `List-Unsubscribe` header is present and
   that Gmail is showing its own "Unsubscribe" link beside the sender name.

Free third-party checks that are worth the two minutes:
`mail-tester.com` (send it a campaign, it scores the whole thing),
Google Postmaster Tools (register the domain — it is the only place you see your
own spam-complaint rate), and Microsoft SNDS.

---

## 2. Ask the mail host its real limits

- [ ] **Per-hour and per-day caps, in writing, from the host.** A shared cPanel
      mail server commonly caps at a few hundred messages an hour. Exceeding it
      gets the account throttled or suspended **mid-campaign**, which is worse
      than sending slowly.
- [ ] **Per-connection / per-session limits**, which is what
      `SEND_BATCH_SIZE` exists for (the connection is closed and reopened after
      that many messages).
- [ ] **Whether a dedicated IP is available**, and whether it is worth it. On a
      shared IP your reputation is partly other people's behaviour. On a
      dedicated IP it is entirely yours, which is better once you send enough
      volume to establish one and worse if you do not.
- [ ] Set `SEND_MAX_PER_HOUR` and `SEND_MAX_PER_DAY` to **below** what the host
      allows, not at it. The shipped defaults (300/hour, 2000/day) are
      placeholders chosen to be safe, not to be right.

---

## 3. Warm up. Do not launch 10,913 on day one.

A domain with no sending history that suddenly emits ten thousand messages looks
exactly like a compromised account, because that is usually what it is.

| Week | Per day | Notes |
|---|---|---|
| 1 | **100** | Start with the most engaged part of the list — people who know you. |
| 2 | **300** | Only if week 1 showed no bounce spike and no spam complaints. |
| 3 | **1,000** | Check Google Postmaster Tools before stepping up. |
| 4+ | **2,500 → 5,000 → 10,000** | Double at most, and only on clean numbers. |

- [ ] `SEND_MAX_PER_DAY` set to this week's figure, not the final one. The cap is
      the mechanism; a note in a calendar is not.
- [ ] **Stop stepping up** if any of these appear, and go back a step:
      - hard bounces above **2%** of sends
      - spam complaints above **0.1%** (one in a thousand) — Gmail's own
        threshold, visible in Postmaster Tools
      - unsubscribes above **0.5%** of sends
      - a sudden drop in open rate, which usually means spam-foldering
- [ ] Send at a steady rate rather than in bursts. `SEND_DELAY_MS` and
      `SEND_PER_DOMAIN_PER_MINUTE` already do this; do not set them to zero to
      "get it over with".

The per-domain-per-minute cap matters more than it looks on a list that is heavy
on one provider. Ten thousand contacts of whom 6,000 are at `gmail.com` is six
thousand messages to one receiver; arriving in a burst is what triggers
throttling.

---

## 4. The list itself

The quickest way to a 2% bounce rate is a list nobody has cleaned.

- [ ] **Know where every address came from.** A scraped or purchased list will
      bounce heavily and generate complaints, and no amount of warm-up fixes it.
- [ ] **Remove role addresses** where they are not the point — `info@`,
      `admin@`, `webmaster@`, `postmaster@`. They attract complaints and rarely
      convert. (For inviting colleges and organisations a role address may be
      exactly who you want, which is fine — just know which it is.)
- [ ] **Syntax-check on import.** The importer already rejects malformed
      addresses and skips suppressed ones; check the dry-run counts rather than
      clicking past them.
- [ ] **Consider a bulk verification pass** on anything old or of unknown
      provenance, before the first send rather than after.
- [ ] **Re-check after every campaign.** `/reports` → Bounces. Hard bounces are
      suppressed automatically; soft bounces are counted and suppressed on
      repetition. The addresses flagged *needing review* are not acted on
      automatically and are worth a look.

---

## 5. One-click unsubscribe, honoured instantly

Already built, and already required by Gmail and Yahoo for bulk senders — but
there are things only the operator can get wrong.

- [ ] Every template contains a visible `{{unsubscribe_url}}`. The preview
      screen warns when it does not; the warning is dismissible, so it is
      possible to send without one. Don't.
- [ ] The two headers reach the recipient **inside the DKIM signature** (§1).
- [ ] **Never remove a suppression in bulk.** A single mistaken unsubscribe can
      be reversed from the confirmation page by the recipient themselves;
      clearing the list because a campaign "reached fewer people than expected"
      is how a sending domain gets destroyed.
- [ ] A bounce suppression is not an unsubscribe and the two never overwrite
      each other — by design. Pressing *resubscribe* on an old email cannot make
      a hard-bounced address mailable again.
- [ ] **Honour replies asking to stop**, which no automation catches. Somebody
      has to read the sending mailbox. The bounce poller reads it too, but it
      reads *past* ordinary human mail without touching it (and without marking
      it read).

---

## 6. Always send the plain-text alternative

- [ ] Every template has a real text body, not an empty one and not a
      copy-pasted HTML dump. The renderer sends both parts; an HTML-only message
      scores worse with every spam filter and is unreadable to anyone whose
      client prefers text.
- [ ] The text part contains the unsubscribe URL. It is not link-tracked by
      design (§9f of PLAN.md), so it is the plain URL — which is also the
      version that still works when the tracker is down.

---

## 7. Content, briefly

- [ ] **No link shorteners.** `bit.ly` in a bulk email is a spam signal, and it
      hides the destination from the filter and the recipient alike. This app's
      own click-tracking redirect is on your domain, which is the difference.
- [ ] **No image-only emails.** A message that is one big JPEG with no text is a
      classic spam shape.
- [ ] **Honest subject lines.** No `RE:` on a first contact, no fake urgency, no
      ALL CAPS, no "you have won".
- [ ] **A real postal address in the footer** (Settings → Organisation). Bulk
      sender guidelines expect one, and in several jurisdictions it is the law.
- [ ] **Attachments cost you.** A PDF on every one of 10,000 messages is both a
      deliverability signal and a lot of bandwidth. Link to it instead where you
      can.
- [ ] Keep the `From` name and address **stable**. Reputation accrues to a
      consistent sender; rotating the From address resets it.

---

## 8. After the first real campaign

Within 48 hours:

- [ ] `/reports` — bounce rate, unsubscribe rate, click rate.
- [ ] `/reports` top banner — is the bounce poller green? A zero bounce count
      from a poller that has never run is not good news.
- [ ] Google Postmaster Tools — spam complaint rate and domain reputation.
- [ ] Did anything at all land in your own test address's spam folder?

If the numbers are clean, step the warm-up up. If they are not, stop and fix
before sending more. Sending more into a reputation problem is the one move that
makes it unrecoverable.

---

## What this app does and does not do for you

**Does:** both `List-Unsubscribe` headers (RFC 2369 and RFC 8058 one-click), a
real one-click unsubscribe page, a plain-text alternative on every message,
per-hour / per-day / per-domain-per-minute throttling, quiet hours, a global
suppression list that imports and sends both respect, open and click tracking
with honest caveats attached to the numbers, and an IMAP bounce poller that
suppresses provably-dead addresses and refuses to act on reports it cannot
prove.

**Does not:** sign your mail (the mail host does DKIM), publish your DNS,
negotiate your sending limits, verify your list, or warm up your domain. Those
are all in this file because they are all yours.

**Cannot, over plain SMTP:** tell you a message was delivered. There are no
delivery receipts. "Delivered" on the reports screen means *no bounce report
arrived*, which is an absence of bad news. If delivery confirmation and
complaint feedback loops genuinely matter at your volume, adding a transactional
provider as a second send driver is the fix — the send layer is already an
interface, and §10 of PLAN.md says so.
