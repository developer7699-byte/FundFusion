# Decision — Google sign-in is one step, and the email code does not follow it

Date: 2026-12-16
Status: accepted (client)
Context: questions round `oauth1` in `questions/data.js`. Amends PRD §9.1.

## What changed

Google OAuth was a seam: `GoogleOauthService` verified an ID token, no module
registered it, no route called it, and the "Continue with Google" button in
the web app signed in a hardcoded demo account. Setting `GOOGLE_CLIENT_ID`
changed nothing, which is the worst state for a credential to be in — it
looked configured and worked by accident.

It is now a real sign-in path, decided as follows.

## The decisions

**The flow is Google Identity Services in the browser** (Q2). The button is
drawn by Google, returns an ID token, and the browser posts it to
`POST /api/v1/auth/google`. No authorization code is exchanged, so **no
client secret exists in this system at all** — `GOOGLE_CLIENT_SECRET` is gone
from the configuration. Only **Authorized JavaScript origins** matter in the
Google console; Authorized redirect URIs stay empty.

**A verified Google email replaces the email code** (Q3). PRD §9.1 requires
email, password, then a one-time code to that address. The code's whole job is
to prove the person holds the mailbox, and a Google ID token carrying
`email_verified` proves the same thing with a stronger claim — mailing a code
to an address Google just vouched for verifies nothing twice.

**The financial gate is unchanged.** An enrolled authenticator still stands in
front of every money movement, and a withdrawal still needs a fresh code of
its own (§8.4). Google sign-in reaches the account, never the money.

**Linking is automatic, and the owner is told** (Q4). A Google sign-in for an
address that already has a password account links to it and posts a SECURITY
notification with an email copy. Automatic because `email_verified` is
required for any link at all; announced because a silent new way into an
account is indistinguishable from a takeover by the person it happens to.

## What holds the edges

- **The link is keyed on Google's `sub`, not the email.** A Workspace address
  can be reassigned to a new person while the address stays the same. A second
  subject claiming an already-linked address is refused outright rather than
  taking it over.
- **An unverified Google address is refused.** Without that check, anyone who
  can set an arbitrary unverified address on a throwaway Google account owns
  whichever account here holds that address.
- **`user.password_hash` is now nullable.** A Google-created account has no
  password at all, rather than one nobody knows. A placeholder hash would make
  the password route look reachable to every reader of the schema, with only
  the entropy of a random seed behind it. Password login against a null hash
  answers "that account signs in with Google" instead of sending someone who
  never chose a password round the reset loop forever.

## Scope that was deliberately not taken

The domain is bought but nothing is deployed (Q1), so only
`http://localhost:5173` is an authorized origin today. Adding the deployed
origins is a console edit, no code change.

`WEB_ORIGIN` and `MAIL_FROM` are the other two settings the same domain
unblocks. They are **documented together** in `.env.example` and left at their
defaults (Q6) — the client changes them at deployment time. The three fail in
similar-looking ways, which is why they are written down in one place.
