# AccessLobby sign-in for DonLoft

DonLoft is an AccessLobby **first-party peer** under the AccessLobby consumer contract v0.1
(`WB-DevWorld/AccessLobby`, `docs/integration-contract-v0.1.md` and `docs/consumer-onboarding.md`).
AccessLobby proves who a person is. DonLoft keeps its own accounts, storage scopes and
permissions, and authentication alone never grants access to files.

## What DonLoft does

| Step | DonLoft behaviour |
| --- | --- |
| Sign in | `GET /auth/login`: authorization code with PKCE S256, `state` and `nonce`. The login attempt is stored server-side and can be used once. |
| Join | `GET /auth/login?intent=join` adds `prompt=create`, which opens AccessLobby's sign-up form. |
| Another account | After a refusal for one account, `GET /auth/login?intent=switch` opens the issuer's end-session endpoint without an ID token, so AccessLobby asks before it signs the person out. AccessLobby keeps one account per browser. |
| Callback | `GET /auth/callback` checks the ID token (signature, issuer, audience, expiry, nonce). It also checks that the access token is signed by the issuer, for `accesslobby-api`, with `azp` set to DonLoft's client and the same `sub`. |
| Person | `GET /v1/me` with that token returns `person.id`. DonLoft links `(issuer, sub)` to `issuer#person.id` and never matches by email. A subject that is already linked cannot move to another person (409). |
| Verified email | When the ID token has `email_verified: true`, the session remembers that address. It opens invitations sent to it and receives notices the person asked for. It never finds, links or merges accounts. Someone without a verified address is sent to `<DONLOFT_ACCESSLOBBY_WEB>/verify-email`; the change counts from their next sign-in. |
| Entry | `GET /v1/application-entry` must answer `admitted: true` for DonLoft's client. |
| Refusal | No DonLoft account or session is created. The browser goes back to the sign-in page it came from with `?signin=<reason>`: `denied`, `closed`, `suspended`, `retry`, `wait`, `unavailable`, `cancelled`, `expired`, `setup` or `refused`. The page explains it. A code DonLoft does not know is `refused`, a problem with this sign-in and never a decision about the person. |
| Session | A random `__Host-` cookie (HttpOnly, Secure, SameSite=Lax) with CSRF protection on writes. Tokens never reach the browser. The session lasts `DONLOFT_SESSION_HOURS` (default 8), or until AccessLobby's receipt expires if that is sooner. |
| Still good? | Sign-in asks for a session receipt (`x-accesslobby-session-receipt: 2`). When a request comes more than 30 seconds after the last answer, DonLoft asks `POST /v1/peer-sessions/status`. If AccessLobby says the sign-in ended (sign-out, suspension, access removed, or 2 hours without use), the session is removed and the request gets 401. If AccessLobby does not answer, the last answer counts for 90 seconds; then requests get 503 `sign_in_unconfirmed` and the session is kept. The receipt is stored encrypted with a key made from the browser's cookie, which DonLoft does not store. |
| Sign out | **Sign out of DonLoft** ends only DonLoft's session. **Sign out of all apps** also sends the browser to the issuer's end-session endpoint, with `id_token_hint` and the registered post-logout URL. |
| Back-channel | `POST /auth/backchannel-logout` accepts only a logout token that is RS256-signed by the issuer, for DonLoft's client, less than 5 minutes old, carrying the logout event, with no nonce and a `jti` not seen before. It ends the sessions with that `sid`, or the subject's sessions when there is no `sid`. This path is outside the staging password gate. |

An AccessLobby without receipts still works: a session
then lasts until it expires or a back-channel logout ends it. Sessions made before this change also
have no receipt. Refresh tokens are not used.

## Apps

Apps that keep files in DonLoft sign in with AccessLobby too. A request with an `Authorization:
Bearer` token is an app's: DonLoft checks the token's signature, audience and age, then asks
`GET /v1/machine-entry?clientId=<DonLoft's client>` and keeps the answer for 30 seconds. An app that is
stopped in AccessLobby, or whose access to DonLoft ends, is therefore out within half a minute.
Setup, the calls an app may make and every refusal are in [apps](../31-apps.md).
AccessLobby's production has the release with sign-in for apps since 28 December 2026 (`79b9883`, by their word); DonLoft hasn't tried it there.

## Register DonLoft on AccessLobby staging (owner and operator)

The values for staging:

| Field | Value |
| --- | --- |
| Request page | https://staging.accesslobby.com/apps → Developer tools |
| Client ID | `donloft-staging` |
| Callback | `https://staging.donloft.com/auth/callback` |
| Sign-out return | `https://staging.donloft.com/server/` |
| Back-channel logout | `https://staging.donloft.com/auth/backchannel-logout` |
| Visibility / admission | `hidden` and `grant_required` while testing; `authenticated_open` to open it |
| Issuer | `https://stagingiam.accesslobby.com/realms/accesslobby-first-party` |
| API | `https://stagingapi.accesslobby.com` |

1. **Request** the app with the values above.
2. **DNS proof.** In Cloudflare, add the TXT record shown on the request at
   `_accesslobby-verify.staging.donloft.com`, then select **Verify DNS record**.
3. **Review and activate** as for Matlao: a first-party review reference recorded by a reviewer
   who is not the owner, then the reviewed activation runner on the staging host
   (`provision-app.js <application-UUID> --plan`, then `--activate-first-party <reference>`).
   The client is public, with PKCE S256. DonLoft works with it as it is; a client secret is optional.
4. **Grant entry** to the testers from `/apps` when the admission is `grant_required`.
5. **Switch DonLoft** in Dokploy → donloft-staging → Environment: set `DONLOFT_AUTH_MODE=oidc`,
   remove `DONLOFT_ALLOW_DEV_AUTH`, and fill in the `DONLOFT_OIDC_*` and `DONLOFT_ACCESSLOBBY_API`
   lines from `deploy/dokploy/.env.example`. Then deploy.
6. **Test:** sign in, Join, refusal without a grant, both sign-out choices, and a back-channel
   logout from a second app.

To undo, set `DONLOFT_AUTH_MODE=dev` and `DONLOFT_ALLOW_DEV_AUTH=1` again and redeploy.

## Team workspaces

A team workspace belongs to one AccessLobby organization. DonLoft keeps no organizations of its own.

- A person chooses the organization they use with DonLoft on AccessLobby
  (`/apps/connected/<client id>/organization`). DonLoft reads it from `GET /v1/my-organizations`
  with the header `x-accesslobby-memberships-contract: accesslobby.memberships.v0.3`.
- An owner or administrator of the organization opens its workspace on DonLoft's Team page. They
  always manage it. Everyone else waits until a manager lets them in, unless the workspace's rule
  says otherwise.
- Membership is asked again after 30 seconds of use. If AccessLobby can't confirm it for 90 seconds,
  team files close until it can. Personal workspaces stay open.
- When AccessLobby says a person has left, their access ends, with the files shared with them, their
  unused invitations and their review links. The files stay with the organization, and public pages
  stay published. DonLoft learns this the next time that person uses it, or within about an hour once it
  [asks by itself](#ask-who-closed-their-account-or-left). Until then their review links still open, so a
  manager who needs them closed at once removes the person on the Team page.
- Choosing another organization only pauses access. Choosing the first one again brings it back.
- An organization never sees a member's personal workspace, and no role in a team opens one.
- DonLoft reads no list of an organization's people: colleagues appear on the Team page after they
  open DonLoft themselves.

| Setting | Meaning |
|---|---|
| `DONLOFT_TEAM_QUOTA_BYTES` | Storage for a new team workspace. Default 2 GB. |
| `DONLOFT_ACCESSLOBBY_WEB` | AccessLobby's website, for the choose-organization link. Worked out from `DONLOFT_ACCESSLOBBY_API` when empty. |
| `DONLOFT_DEV_TEAMS` | Test sign-in only: teams as JSON, for example `[{"id":"cetech","name":"CETECH","members":{"ama":"owner"}}]`. |

## Ask who closed their account or left

**Status: built, off, never tried on staging** (25 December 2026). With it on, DonLoft asks AccessLobby once
an hour about the people it knows and their teams; [what each answer does](../closing-an-account.md#when-the-accesslobby-account-ends-first).
AccessLobby staging has it since release `632c4e5`. Its production does not, and no date is set.

1. **Make a key pair** on a trusted computer. The private key never goes to AccessLobby or into this repository.

   ```sh
   openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out standing-private.pem
   openssl pkey -in standing-private.pem -pubout -out standing-public.pem
   base64 -w0 standing-private.pem    # one line, for step 5
   ```

2. **Register a service** at https://staging.accesslobby.com/apps/manage/agents, signed in as the owner of the
   DonLoft app. Kind: service, not AI agent. App: DonLoft, to read.
3. An AccessLobby operator **approves** it.
4. **Paste the public key** on the service's page and wait until the page says that sign-in is ready.
5. In DonLoft's environment set `DONLOFT_STANDING_SERVICE_ID` (the service's ID) and `DONLOFT_STANDING_KEY`
   (the line from step 1), and deploy.
6. **Check:** `/metrics` shows `donloft_job_failures` for `check-standing` at 0. Otherwise the log says
   `timed job failed` with AccessLobby's code, such as `machine_access_denied`: not approved, not ready,
   another owner, or stopped.

Before production: the owner approves the changed sentences in the terms and the privacy notice. To switch it
off, empty both settings and deploy; nothing is deleted on AccessLobby's word after that.

## Register DonLoft on AccessLobby production

**Status: prepared, not sent.** Only the production address (`SITE_HOST`) is missing. The owner sends
the request, because AccessLobby makes the person who asks the app's owner.

| Field | Value |
| --- | --- |
| Request page | https://app.accesslobby.com/apps → Developer tools |
| Name | DonLoft |
| Client ID | `donloft` |
| Type | Website, first party, public client with PKCE S256 |
| Callback | `https://SITE_HOST/auth/callback` |
| Sign-out return | `https://SITE_HOST/server/` |
| Back-channel logout | `https://SITE_HOST/auth/backchannel-logout` |
| DNS proof | TXT record at `_accesslobby-verify.SITE_HOST`, value shown on the request |
| Visibility / admission | `discoverable` and `grant_required` from the start; `authenticated_open` later, to open it to everyone. Visibility, name and client ID can't change once the app is active |
| Issuer | `https://accounts.accesslobby.com/realms/accesslobby-first-party` |
| API | `https://api.accesslobby.com` |

1. The owner sends the request and adds the TXT record in Cloudflare, then selects **Verify DNS record**.
2. An AccessLobby reviewer who is not the owner approves it, and an operator activates it.
3. The owner grants entry to the first testers.
4. The production environment already has the issuer, API and client ID (`deploy/production/.env.example`).
5. Test sign-in, Join, a refusal without a grant, both sign-outs and a back-channel logout, then open it.

AccessLobby's production offers the 12-hour session receipts since 27 December (their note on
[issue 346](https://github.com/WB-DevWorld/AccessLobby/issues/346), 28 December). The entry rule can change
after a review, because their production runs `79b9883` since 28 December, 15:11 UTC (their note, same issue).
Nobody has made such a change there yet.

Team workspaces need the memberships contract v0.3, which that release contains.
DonLoft hasn't tried it on their production; it passed with the same code on a test machine.
