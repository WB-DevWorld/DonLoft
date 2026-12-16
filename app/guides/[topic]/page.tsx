import { notFound } from 'next/navigation'
import './guide.css'
const guides = [
  [
    'developers',
    'For developers',
    'Give an app one file version',
    'Try an integration',
    'developers',
    '/media/studio.jpg',
    'Choose an app and a record|In the Developers console, choose a Matlao post, an AIM PIM product or a Records attachment. Pick a sample asset to see the proposed request. Its identifiers are fictional. No developer key is needed.',
    'Check the request|A handoff names the application, the destination record, one file revision, an allowed action, a purpose and an expiry. In the proposed service, the app checks its own record permissions. DonLoft checks the file grant.',
    'Test out-of-order events|Send the ready event, then withdraw access. Replay the earlier ready event. Its revision is now stale, so the record stays withdrawn. This console simulates the contract in memory.',
  ],
  [
    'media',
    'Media delivery',
    'Fit the image to the screen',
    'Explore Media',
    'media',
    '/media/hills.jpg',
    'Preserve the original|Open an image in Media and inspect its details. Check the dimensions and compare the file size with the version you want to share. Use disposable files in this local preview.',
    'Make a smaller copy|Open Processing, choose a target width and generate a new image. Download the result to your device. DonLoft keeps the source version intact.',
    'Check its destination|The Matlao example lets you rehearse a delivery failure, retry and withdrawal. No posts are created. In a connected app, each post needs its own authorization.',
  ],
  [
    'migration',
    'Export & migration',
    'Take your work with you',
    'Open Storage',
    'storage',
    '/media/coast.jpg',
    'Choose your scope|Switch to the correct workspace and open Storage. Choose Export workspace. Your originals, folders, tags and earlier revisions travel together. Include Trash only if you need it.',
    'Decide whether to include permissions|Access details are optional and can include personal information. Keep that archive private. A policy snapshot describes the old access and cannot grant permission in another service.',
    'Verify every part|Download every ZIP and compare the SHA-256 values in manifest.json with the extracted files. Keep the original workspace until the destination has verified the files and recreated the permissions you want. There is no live transfer in this preview.',
  ],
  [
    'access',
    'Privacy & access',
    'Know what a reviewer can see',
    'Review access',
    'shared',
    '/media/baobab.jpg',
    'Choose a review policy|Only this version keeps the link fixed even after a new upload. Follow edits lets reviewers see your next draft. Follow published versions changes only when you deliberately update a publication.',
    'Check before you withdraw|Inspect the original from Private. A person, an application and a gallery can each use the same file independently. Remove the one permission you intend to withdraw or use Make private to end every use.',
    'Know what stays behind|Withdrawing a link cannot recall an earlier download. Preview files remain in this browser profile after sign-out. Use only disposable files. Resetting the local demo in Settings removes the local workspace data for both sample workspaces.',
  ],
  [
    'collections',
    'Public collections',
    'From a private folder to a gallery',
    'Create a collection',
    'collections',
    '/media/studio.jpg',
    'Select the work|Choose New collection, add a name and select the files you want a visitor to see. A draft keeps those selections together until you are ready.',
    'Publish a specific edition|Review the selection and publish it. Open the gallery to see the recipient view. The file names and versions stay fixed while you keep working on your private originals.',
    'Take the gallery down|Withdraw the link in Collections. The originals stay in Private. The preview makes a link for this browser profile only.',
  ],
  [
    'requests',
    'File requests',
    'Collect files without opening your folder',
    'Open Requests',
    'requests',
    '/media/ama.jpg',
    'Set a deadline|Create a request with a title the contributor will recognize. Pick an expiry. DonLoft makes a destination in Private.',
    'Try the upload page|Open the local link in the same browser profile. Check the title and the file limits. A contributor can add a file without browsing previous submissions.',
    'Close the request|Open the destination folder to check what arrived. Close the request to stop submissions. Previously received files remain available to the owner.',
  ],
  [
    'compare',
    'Compare versions',
    'Check two versions before you share',
    'Try version comparison',
    'compare',
    '/media/campaign3.png',
    'Start with two versions|Open Coastal campaign.pdf in Personal for a visual example. In Private, open a file and choose Compare versions. If you have only one copy, add another revision from Version history first.',
    'Inspect the changes|Choose a version on each side. Switch between a side-by-side view and a draggable split for pictures and PDFs. Page and zoom controls move both sides together. Open Location notes.txt to see line changes.',
    'Mark a change|Open comments on the version you want. Leave a note or mark an area on a picture or PDF page. To collect feedback, enable comments when sharing a fixed version. Reviewers can use that link in this browser profile until it expires or is replaced. Your private notes stay separate.',
    'Use the right revision|Select which version to use at the bottom. Restore adds a revision. Share makes a fixed review link. Publish pins the selected version to a local page. Review any existing links before you confirm. These links work only in this browser profile.',
  ],
  [
    'releases',
    'Release notes',
    'What changed in DonLoft',
    'Explore the workspace',
    'home',
    '/alpine.webp',
    'v0.3.3 · December 2026|The local operations preview now compares costs by customer, workspace and application. Your files and current plan stay unchanged.',
    'v0.3.2 · December 2026|Pin feedback to a photo or PDF page and track comments separately on each revision. File owners can invite reviewers to comment on a fixed version.',
    'v0.3.1 · December 2026|Compare two file versions, check content changes and choose the exact revision to restore, share or publish.',
    'v0.3 · December 2026|Build a gallery, request files, inspect app uses and create smaller image copies. Save searches, customize Home and explore developer, team and operations scenarios. This release stores files locally.',
    'v0.2 · December 2026|Introduced the visitor website, Home, local workspace selection, example collections and a portable workspace archive.',
    'v0.1.1 · December 2026|The original Private-first experience added consistent publication previews, offline media support and improvements to ZIP downloads.',
  ],
]
type Props = { params: Promise<{ topic: string }> }
export const dynamicParams = false
export function generateStaticParams() {
  return guides.map(([topic]) => ({ topic }))
}
async function resolveGuide({ params }: Props) {
  const { topic } = await params
  return guides.find((row) => row[0] === topic) ?? notFound()
}
export async function generateMetadata(props: Props) {
  const [slug, , heading, , , img, desc] = await resolveGuide(props)
  return {
    title: heading + ' · DonLoft',
    description: desc.split('|')[1],
    alternates: { canonical: '/guides/' + slug + '/' },
    openGraph: { title: heading, images: [img] },
  }
}
export default async function Guide(props: Props) {
  const [slug, name, title, cta, route, img, ...content] = await resolveGuide(props)
  return (
    <div className="read3">
      <header>
        <a href="/#welcome" className="logo">
          <img src="/mark.svg" alt="" />
          DonLoft
        </a>
        <a href="/#help-center">Help center</a>
        <a href="/#home">Open workspace</a>
      </header>
      <main>
        <section>
          <div>
            <small>{name}</small>
            <h1>{title}</h1>
            <a href={'/#' + route}>{cta}</a>
          </div>
          <img alt="" src={img} />
        </section>
        <div className="copy3">
          <article>
            {content.map((c) => {
              const [h, p] = c.split('|')
              return (
                <div key={h}>
                  <h2>{h}</h2>
                  <p>{p}</p>
                </div>
              )
            })}
            {slug === 'releases' && (
              <p>
                <a href="https://donloft-review.elated-stone-6921.chatgpt.site">Review v0.1.1</a> ·{' '}
                <a href="https://donloft-v02.elated-stone-6921.chatgpt.site">Review v0.2</a> ·{' '}
                <a href="https://donloft-v03.elated-stone-6921.chatgpt.site">Review v0.3</a>
              </p>
            )}
          </article>
          <nav aria-label="More guides">
            <b>DonLoft guides</b>
            {guides.map(([s, n]) => (
              <a key={s} aria-current={slug === s ? 'page' : undefined} href={'/guides/' + s + '/'}>
                {n}
              </a>
            ))}
          </nav>
        </div>
      </main>
      <footer>DonLoft v0.3.3 · Local frontend preview</footer>
    </div>
  )
}
