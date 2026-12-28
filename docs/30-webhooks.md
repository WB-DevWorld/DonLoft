# Webhooks: telling connected apps what changed

When something changes in a storage scope, DonLoft can send a signed message to a web address the owner chose. This page is the contract for a receiving app and records what the code does. No peer app is connected yet. A connected app's webhooks are set by the person who connected it, on its card on the Developers page ([apps](31-apps.md)).

## What arrives

An HTTPS `POST` within a few seconds of the change:

```
content-type: application/json
webhook-id: 0b6c…            the event ID, the same on every retry
webhook-timestamp: 1766366400  when this attempt was made (Unix seconds)
webhook-signature: v1,K5oZ…=   one or more signatures, separated by spaces

{"type":"entry.trashed","timestamp":"2026-12-22T01:20:00.000Z",
 "data":{"scopeId":"…","resourceId":"…","revision":4,"itemCount":1,"itemIds":["…"],"complete":true}}
```

`timestamp` is when the change happened. Messages carry IDs only, never file names, people or links. Read the item through the API to learn more, with your own access.

| Type | `resourceId` | Also in `data` |
| --- | --- | --- |
| `entry.created` | the folder or file | `copiedFrom` for a copy, `requestId`, `versionId` and `safety` for a file-request upload |
| `version.created` | the file | `versionId`, `newFile`, `safety` |
| `version.available` | the file | `versionId`, `safety`: it passed the virus check and can be opened now |
| `version.blocked` | the file | `versionId`, `safety`, `reason`: nobody can open or share it ([file safety](33-file-safety.md)) |
| `version.restored` | the file | `versionId`, `restoredFrom` |
| `entry.updated` | the renamed or moved item | |
| `entry.trashed`, `entry.restored` | the item | `itemCount`, `itemIds`, `complete` |
| `entry.purged` | the item | the same, plus `bytes` and `reason` (`owner`, `retention` when its time in Trash was over, or `expired` for a temporary app file) |
| `version.removed` | the file | `versionIds` of earlier versions deleted for good, `bytes` freed, `reason` (`owner`, or `retention` for the workspace's limit). The current version is never among them |
| `grant.created`, `grant.revoked` | the file or folder | `accessId`, and `versionId` when only one version was shared |
| `review.created` (replaces any earlier review link) | the file | `mode`, `versionId` when pinned |
| `review.ended` | the file | |
| `review.answered` | the file | `versionId`, `linkId`, `answer` (`approved` or `changes`). The name and the note are not in it |
| `page.published` | the file | `versionId` |
| `page.withdrawn` | the file | |
| `handoff.created` | the received file | `replaces` when it takes the place of an earlier one, `pickId` when the app asked for it |
| `handoff.ended` | the received file | |
| `upload.aborted`, `.expired`, `.rejected`, `.conflict`, `.failed` | the upload | |
| `retention.changed` | the file | `holdId`, `kind`, `change` (`placed`, `extended`, `shortened` or `ended`), `until` for a retention ([evidence](32-evidence.md)). A retention that reaches its date sends nothing |
| `webhook.test` | none | sent only when the owner asks |

- A new file sends `version.created` with `newFile: true`, not `entry.created`.
- When `safety` is `pending`, wait for `version.available` before you download it. Any other value can be opened at once.
- Trashing, restoring or purging a folder is **one** event. `itemIds` lists everything it covers, up to 1,000; when `complete` is false, list the scope again.
- Trashing also ends all sharing of everything it covers (people, invitations, review links, public pages, galleries, deliveries and file requests), without separate events. Restoring does not bring any of it back. Treat `entry.trashed` as a withdrawal.
- `handoff` events go to the app that was given a file, not to the person's own webhooks. `resourceId` is the ID to use with `/received`.
- A link or access that reaches its own expiry date sends nothing. Gallery (collection) changes are not reported yet.
- New types and fields can be added. Ignore what you do not know.

## What a receiver must do

1. **Check the signature** over the raw body, and refuse a `webhook-timestamp` more than five minutes off. The format is [Standard Webhooks](https://www.standardwebhooks.com/), so its libraries work unchanged.
2. **Answer 2xx within 15 seconds**, then do the work.
3. **Ignore a `webhook-id` already handled.** Delivery is at least once.
4. **Do not rely on order.** `revision` is the item's revision: never let a lower one undo a higher one. Events that do not change the item itself, such as `grant.revoked`, can share a revision with others; read the current state when in doubt.

```js
import { Webhook } from 'standardwebhooks'
const event = new Webhook(process.env.DONLOFT_WEBHOOK_SECRET).verify(rawBody, req.headers)
```

## Retries

Anything but 2xx is a failure, redirects included. Retries wait 5 seconds, 5 minutes, 30 minutes, then 2, 5, 10, 14, 20 and 24 hours, each up to a fifth longer: ten attempts over about three days. A longer `Retry-After` (up to a day) is respected.

- After the last retry the delivery is `failed`. If the address accepted nothing since that delivery was queued, the webhook is switched off (`disabled`, reason `failing`).
- `410 Gone` switches it off at once (reason `gone`).
- While a webhook is paused or off, its events wait. Switching it on sends them. A failed delivery can be sent again by hand.
- Events and delivery records are kept 30 days. After a longer gap, list the scope again.

## Managing them

Owners can do all of this in DonLoft under Settings, Webhooks (`components/Webhooks.tsx`), or through the API. The full contract is in `06-api.yaml`.

| Call | Does |
| --- | --- |
| `GET /v1/scopes/{scope}/webhooks` | List them, and every event type |
| `POST /v1/scopes/{scope}/webhooks` | Add one: `{"url": "https://…", "events": []}`; empty means all. The answer holds the signing secret, shown once. Up to 10 a scope |
| `PATCH …/webhooks/{id}` | Change `url`, `events` or `state` (`active`, `paused`) |
| `DELETE …/webhooks/{id}` | Remove it and what it had waiting |
| `POST …/webhooks/{id}/secret` | New secret. Both sign for `overlapHours` (24 by default; use 0 after a leak) |
| `POST …/webhooks/{id}/test` | Send `webhook.test` |
| `GET …/webhooks/{id}/deliveries?state=failed` | The latest 100, with attempts, status and error |
| `POST …/deliveries/{eventId}/retry` | Send a failed one again |

## How it works

- The event row (`outbox`) is written in the same transaction as the change (`api/src/events.ts`), so one never exists without the other.
- Every five seconds the relay (`api/src/webhooks.ts`) queues each new event once per webhook, then sends what is due. Several API processes can run it at once. A delivery is leased for two minutes, so one cut off by a restart is sent again.
- A failing address gets one request at a time, so it does not hold up the others.
- **Addresses are chosen by people, and DonLoft calls them from inside its own network.** Only `https://` on port 443 is allowed, and never a private, local or special-purpose address. The name is resolved and checked on every send, the connection uses the checked address, and redirects are not followed. `DONLOFT_WEBHOOKS_ALLOW_LOCAL=1` lifts this for local testing and is ignored in production.
- Signing secrets are stored readable in the database, because signing needs them. Someone holding a database backup could forge messages to a receiver, but not read files. The receiver answer's body is never stored.

## The event list

`GET /v1/scopes/{scope}/events` gives the same events in order, for an app that missed webhooks or does not use them. A connected app reads its own storage's list, and an owner reads theirs.

- Start with `?from=end` to get a `cursor` for now (changes from the last few seconds may still follow it), or with nothing for the oldest event still kept. Save `cursor` after handling the `items`, and send it next time. `more` says whether to ask again at once.
- Each item has the webhook's ID, type, timestamp and data. Handle each ID once, whichever way it came first.
- An event is in the list within a few seconds of the change. One that appears later never gets a place before a saved cursor.
- Events are kept 30 days. `410 events_gone` means some after your cursor are gone, or DonLoft was restored from a backup. List the scope again, then start with `?from=end`.

## Not built yet

Webhooks that an app sets for itself instead of the person who connected it.
