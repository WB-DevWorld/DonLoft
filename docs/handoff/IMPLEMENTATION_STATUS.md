# Implementation status

**14 December 2026 · 0.2.0 · Phase 6 frontend review**

This separate preview preserves 0.1.1 for comparison. The owner requested frontend and QA first. Phase 7, including NestJS, PostgreSQL, AccessLobby authentication and remote storage, awaits review.

| Area | Current implementation |
| --- | --- |
| Entry | `app/page.tsx`, `components/FrontDoor.tsx` and `lib/journeys.ts` handle public routes, sample sign-in, workspace selection and local recipient links. |
| Workspace | `components/Workspace.tsx` provides Home and the app picker. `components/Actions.tsx`, `lib/usage.ts` and `lib/access.ts` cover audience, consent and revision selection. |
| Files | `lib/model.ts` handles organization and versions. `lib/blobs.ts` stores bytes locally. `lib/download.ts` handles ordinary downloads. `lib/export.ts` and `components/StoragePlan.tsx` provide workspace export, storage and sample billing. |
| Checks | 41 tests passed and 54 offline assets were verified. See the [current browser report](../11-review-guide.md) for demonstrated workflows and remaining coverage. Keep local test pages outside the release export. |

Use a disposable profile. This frontend does not enforce production access control or provide cloud backup. Ask the owner to compare entry, Home versus Private, mobile navigation and revision visibility. Track physical device and assistive technology results separately.
