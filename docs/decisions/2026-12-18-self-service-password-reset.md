# Self-service password reset (questions round pwreset1)

2026-12-18. The PRD is silent on password reset in either direction, so this
records the call rather than amending the spec.

Before this, `/forgot-password` was a notice screen: "Email OTP password reset
is disabled", pointing at Google sign-in or the support desk. Nothing stood
behind it. The parts it needed already existed — the `RESET_PASSWORD` OTP
purpose, its email template, and the Resend sender that login and registration
already use.

| Question | Answer |
| --- | --- |
| Q1 Does v1 get a working reset? | Build it: request a code, verify it, set a new password |
| Q2 What shape? | Two steps, reusing the OTP screen and its resend cooldown |
| Q3 A Google account asks to reset? | Say plainly it is a Google account, send them to the button |
| Q4 Does a completed reset end other sessions? | Yes — every session is revoked |

## What follows from the answers

**Two routes, both throttled like the other credential routes.**
`POST /v1/auth/password/forgot` opens a `RESET_PASSWORD` challenge;
`POST /v1/auth/password/reset` takes the code and the new password together.
Neither issues a session.

**An unknown address gets the same answer as a known one.** `login` is careful
not to tell a stranger which addresses bank here, and a reset route that
answered differently would be that oracle instead.

**A Google account is the one case answered plainly (Q3).** It has no password
hash, so no code and no new password could ever sign it in; `login` already
gives this exact answer, and a generic reply would send someone round a loop
that cannot finish.

**The reset revokes every session (Q4).** A reset is what someone does after
losing control of a password, so a refresh token issued before it may belong to
whoever took it. Changing the lock and leaving the intruder inside is not a
reset. Nothing is issued in its place: the new password signs in through the
ordinary two-step login, and the authenticator still gates every money
operation (PRD §9.1).

**The OTP screen serves three flows now** — login, register, reset — so the
resend endpoint accepts `RESET_PASSWORD` alongside the other two, and the 30s
cooldown works the same in all three.
