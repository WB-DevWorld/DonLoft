# Glossary

Words as DonLoft uses them. Words shown to people are in the [experience standard](../quality/EXPERIENCE-STANDARD.md#words).

| Word | Meaning |
| --- | --- |
| **AccessLobby** | The product that signs people and apps in, for DonLoft and others. DonLoft keeps no passwords |
| **App (connected app)** | Another product's server that stores or opens files in DonLoft |
| **App kit** | The TypeScript client in `kit/` that such an app installs |
| **Back-channel logout** | AccessLobby's server telling DonLoft's server that a sign-in ended |
| **Block (takedown)** | DonLoft's staff close a file, page or workspace to everyone outside it |
| **Collection** | A set of file versions with one public page, the gallery |
| **Connected mode** | The web app built with an API address. The opposite is the demo |
| **Content** | The bytes of a version, known by their SHA-256 |
| **Contract test** | The test that compares the API document with the server |
| **Dokploy** | The hosting platform that runs staging |
| **Edge** | A small program at Cloudflare, close to the visitor. There are two, both switched off |
| **Entry** | A file or a folder |
| **Gate** | On staging: the password in front. In production: one of seven conditions before the first deploy |
| **Grant** | Permission for one person to open one version |
| **Handoff** | A version a person gave to an app until a date |
| **Hold** | A mark that keeps a file from being deleted for good |
| **Idempotency key (repeat key)** | A number sent with a change, so that a retry does not do it twice |
| **Intent** | The named command for what a person did |
| **Journey** | A browser test of a whole task |
| **Lease** | A job's reservation by one copy of the API, which ends by itself |
| **Operator** | A person who runs DonLoft, named in the settings |
| **Outbox** | The table where events wait, written together with the change |
| **Owner** | In the code: the highest role in a workspace. In these documents, "the owner" is the person who decides about DonLoft |
| **Peer** | Another product of the same family. None is above the others |
| **Placement** | Where content is stored |
| **Principal** | A person or an app that can hold permissions |
| **PWA** | A website that can be installed and opened offline |
| **Quota** | How much a workspace may store |
| **Receipt** | Two meanings. AccessLobby's session receipt: proof of a sign-in that can be asked about. Command receipt: the stored answer to a repeated request |
| **Rendition** | A smaller picture made from a file |
| **Review link** | A secret address that opens one file without an account |
| **Scope** | A workspace: personal, organization or application |
| **Smoke test** | A short check from outside that a deployed DonLoft is up and current |
| **Stand-in** | A test server that plays the part of a real one |
| **Version** | One saved state of a file |
| **Webhook** | A signed message DonLoft sends to an app when something changes |
| **Withdraw** | End a link or an invitation |
