# Page checks

> New findings go in the [experience audit](quality/EXPERIENCE-AUDIT.md). This page is the record of the 23 December round.

**23 December 2026.** Every page was opened at 390 and 1280 pixels wide against a real DonLoft server, once with no files and once with files. The checks come from ten that the Matlao team found useful. They have not been tried with first-time users.

| Check | Page | What was wrong | Result |
| --- | --- | --- | --- |
| Plain words, and true ones | Website, Help center, guides, Privacy & access, Plans | On a real server they said that files stay in the browser, have no backup, and that links only work in one browser | Each build now says what is true for it. `tests/words.test.ts` fails if browser-preview wording returns to Help or the guides |
| No dead ends | Website | "Try in the demo" led nowhere on a real server | Leads to signing up, then to the page it named |
| No dead ends | Sign-in | When a sign-in ended or the server did not answer, the reason was never shown | Shown until dismissed |
| No dead ends | Shared, Public, Recent, Starred, Offline, Trash, Private, Media, Activity | Empty pages gave the same vague line, or suggested clearing filters that were not set | Each says what belongs there and the next step (`components/EmptyPage.tsx`) |
| Nothing covers the work | File menus | "Move to Trash" was cut off at the bottom of the screen | Menus measure themselves and stay on the screen, and name their file |
| Nothing covers the work | Upload panel | Stayed over the files after everything was saved | Closes by itself, unless it is in use, was opened by hand, or a file needs attention |
| One main button | Collections | Two buttons did the same thing on an empty page | One |
| One name per thing | Browser tabs, Settings | "Drop", "Billing", "Offline shell" | The names used on the pages |
| No dead ends | Developers | Someone who may not connect apps was not told what to do next | Says who to ask |
| No dead ends | Apps | The practice page had no way to the real app connections | Links to Developers. Since 24 December the page is real: it lists only apps that are connected, and says so when there are none |
| Plain words, and true ones | Developers, an app's webhooks | Said "your files", but an app has files of its own | Says "this app’s files" |
| Plain words, and true ones | Shared | Said that files you share appear there, but an invitation nobody has opened does not | Says when a shared file appears |
| One name per thing | Offline, Trash, Publish, file details | "Pinned", "offline shell" and "unpublished" for things the menus call something else | The words in the menus |
| No dead ends | Storage, Plan & billing | A full workspace showed a full bar and nothing else | Says that uploads are refused and how to make room |
| Small and large screens | Plan & billing, Operations | On a phone the last columns of a table were off the screen: the plan chooser and what each workspace costs | They fit at 390 pixels |
| Plain words, and true ones | Private, Shared and Offline in a team's workspace | Said "Only you can see them" about files the whole team can open | Say who can open them, and where your own files are |
| Nothing covers the work | Upload panel | After "Clear finished" an empty panel stayed over the page | Closes |
| One main button | Team | The button that removes someone looked different from every other one, and came before Cancel | Red, after Cancel |
| Small and large screens | File details | Three tabs took two lines on a phone | One line |
| Small and large screens | Developers | "Connection details" and "Webhooks" were hard to tap | Taller |
| Small and large screens | Server files | Notes were shown in giant letters on wide screens | Normal text |
| Small and large screens | Sidebar | Half the list was hidden with no sign of it, and the open page could be out of view | Fades at the edge and brings the open page into view |
| Small and large screens | Top bar at 320 pixels, offline | Pushed the page sideways | Fits |
| No dead ends | Storage | A full workspace could only be emptied through Trash; earlier versions could not be deleted (24 December) | A Clean up section shows what could go, and an owner can delete earlier versions or limit them after seeing what that removes |
| Plain words, and true ones | Trash | Said 30 days for everything | Says the workspace's own number, and each item says how long it has left |
| Plain words, and true ones | Website, guides, Developers, Media, the description search engines show | On a real server they still spoke of samples, a simulator and a local workspace (28 December) | The guides for a real server are written out in `lib/serverGuides.ts`. The built pages and the open screens are searched for preview wording (`tests/demoWords.mjs`) |
| No dead ends | Website, example collection | "Save a copy" was refused on a real server (28 December) | The example is uploaded as a file of your own |
| Small and large screens | Settings | The note under "Use less data" covered its name, and its switch was squeezed (28 December) | Name, note and switch each have their place |

The company details in Terms and Privacy are still missing.
