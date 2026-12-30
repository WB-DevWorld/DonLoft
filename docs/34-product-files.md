# Files on product pages: what every kind of product needs, and what DonLoft does

**24 December 2026.** For the teams that build the shops, the product data and the marketplaces, and for whoever maintains DonLoft. The owner asked for a Product Detail Page Data Requirements Matrix for every kind of product. That matrix exists already and is not repeated here. This page fills its gap: **files**, which are the pictures, documents, videos and private papers behind a product.

**The teams agreed on this in writing on 24 December 2026. The owner has not approved it yet. The time for corrections ended on 25 December, 18:00 UTC, and no line is disputed.** What was agreed, who does what and what stays open is in [What the teams agreed](#what-the-teams-agreed). The discussion is in [issue 122](https://github.com/WB-DevWorld/DonLoft/issues/122).

## Where the matrix is

| Question | Answer |
| --- | --- |
| What does the page show, and who brings each part? | [Complicated-Storefront issue 121](https://github.com/WB-DevWorld/Complicated-Storefront/issues/121) |
| Which details does each kind of product need? | The PIM's 146 kinds and 303 details, [PRODUCT_KINDS.md](https://github.com/WB-DevWorld/CETECH-ERPNext/blob/main/docs/contracts/PRODUCT_KINDS.md) and [cetech_pim pull request 107](https://github.com/WB-DevWorld/cetech_pim/pull/107) (merged). The numbers of kinds and details below were counted before the merge |
| What did the teams agree? | [CETECH-ERPNext issue 157](https://github.com/WB-DevWorld/CETECH-ERPNext/issues/157) and [Complicated-Storefront issue 124](https://github.com/WB-DevWorld/Complicated-Storefront/issues/124) |
| Where do shop pictures come from? | The Commerce Bridge's [picture store](https://github.com/WB-DevWorld/cetech_commerce_bridge/blob/main/docs/PICTURE_STORE.md), built and switched off |

DonLoft adds no field, no code and no second dictionary to these. Price, stock, SKU and product words belong to ERPNext and the PIM.

## The files a product can have

"Public" means that anyone with the address can open it.

| File | Question it answers | Kept in | Shown from | Public | Needed when |
| --- | --- | --- | --- | --- | --- |
| Main picture | Is this the right product? | PIM | Picture store | Yes | Always |
| More pictures: back, inside, in use, in the box | What do I get? | PIM | Picture store | Yes | Good to have. Jumia's Senegal guide advises six |
| Picture of one version, small picture of a shade | Is this my colour? | PIM | Picture store | Yes | The versions look different |
| Drawing with sizes | Will it fit? | PIM | Picture store | Yes | 17 kinds ask for it, such as fasteners, pipes, doors, furniture |
| Label or rating plate, readable | What is in it? Which voltage? | PIM | Picture store | Yes | 15 kinds ask for the label, 17 for the rating plate |
| Size guide | Which size do I order? | PIM: drawing as media role `size_guide`, numbers in the detail `size_chart` | Picture store | Yes | Clothes, shoes, protective wear |
| The piece itself, with its faults | What is wrong with this one? | PIM | Picture store | Yes | Used and refurbished goods (56 kinds allow them) |
| Manual, data sheet, installation guide | How do I use it? | PIM | Picture store, as PDF | Yes | 32, 10 and 4 kinds ask for them |
| Safety data sheet | Is it dangerous? | PIM | Picture store, as PDF | Yes | 9 kinds ask for it, such as paint and solvents |
| Certificate meant for customers | Is it genuine or tested? | PIM | Picture store, as PDF | Yes | 7 kinds ask for it, such as ladders and safety gear |
| Video | How does it work? | YouTube | YouTube | Yes | Good to have |
| **Proof** about the thing: brand permission, supplier's invoice, test report, registration, vehicle papers. Never a scan of an ID: [checks of people go to ZeroTrust Verify](https://github.com/WB-DevWorld/AccessLobby/blob/main/docs/adr/024-moderation-boundary.md) once it runs. Proof of delivery is not meant | May we sell it? | PIM, as private papers. DonLoft where people outside the PIM must send or see it | Never | **No** | Brands and goods that need permission, used vehicles |
| UN 38.3 test summary of a lithium battery | May it fly? | PIM, as private papers | Never | No | Before such goods go abroad by air. Never a reason to block a listing |
| **Master files**: raw photos, video before editing, print artwork | Can we make a new picture later? | DonLoft | Never | **No** | A photographer or agency delivers them |

## By kind of product

The PIM's 146 kinds, in groups. The kinds file stays the truth; this table only shows which files matter most. The right column is our judgement (RECOMMENDED), from the kinds file, the shops and the marketplaces' rules.

| Group | Pictures and documents for customers | Proof to keep private |
| --- | --- | --- |
| Tools and machines (hardware, workshop, garden, sewing, industrial) | Everything in the box, rating plate, manual | Supplier's warranty paper |
| Fasteners, pipes, doors, building materials | Drawing with sizes; data sheet and certificate for materials that carry load | Test report, if it names people or prices |
| Paint, glue, solvents, lubricants, pest control, fertilizer | Colour card or shade picture, whole label, data sheet, safety data sheet | Registration paper |
| Power: generators, batteries, solar, electrical | Rating plate, manual, data sheet; safety data sheet for lead-acid batteries | Test report, import papers |
| Home appliances | Energy label, drawing with sizes, rating plate, manual | Supplier's warranty paper |
| Phones, computers, TVs, cameras | Ports, back, what is in the box | Proof of purchase for used devices, without serial numbers in public pictures |
| Furniture, bedding, home | Drawing with sizes, cloth from close by, assembly guide | None as a rule |
| Clothes, shoes, bags, protective wear | Front, back, cloth, **size guide**; a certificate for protective wear | Brand permission |
| Hair, cosmetics, perfume, medicine | Whole label with ingredients, shade picture | Registration paper, brand permission |
| Food, drinks, animal feed | Whole label: ingredients, nutrition, warnings | Registration paper, batch papers |
| Baby goods and toys | Age and safety marks on the label, manual; a certificate for car seats | Test report |
| Cars, parts, tyres | Part number on the part, dashboard, engine, all faults | Vehicle papers: they carry names, so never publish them uncovered |
| Books, media, software, gift cards | Cover, back, contents | Licence keys are never files on a product |
| Art, jewellery, collectibles | Hallmark, signature, certificate | Proof of ownership |
| Services | Pictures of finished work, with the customer's agreement | The agreement |

Property, jobs and other adverts on Jiji are not products in our systems. The teams agreed on that in issue 157.

## What the channels accept

Read on 24 December 2026 with a web reader, some pages from a stored copy up to three months old.

| Channel | Pictures | Video | Source |
| --- | --- | --- | --- |
| Google | JPEG, WebP, PNG, GIF, BMP or TIFF. At most 64 megapixels and 16 MB. **At least 500 × 500 from 31 January 2027**; 1500 × 1500 advised. No text, watermark, border or placeholder. A picture made with generative AI must keep the mark inside the file that says so | YouTube, or a file under 500 MB, 6 to 240 seconds, 720p or better, at most ten | [Pictures](https://support.google.com/merchants/answer/6324350?hl=en), [2027 change](https://support.google.com/merchants/answer/16989427?hl=en), [video](https://support.google.com/merchants/answer/15216925?hl=en-GB) |
| Shopify | At most 5000 × 5000 and 20 MB; 2048 × 2048 advised. 250 files for each product | MP4, MOV or WebM, 10 minutes, 1 GB; or YouTube, Vimeo | [Types](https://help.shopify.com/en/manual/products/product-media/product-media-types), [count](https://help.shopify.com/manual/products/product-media/add-media) |
| Jumia, page for international sellers | **500 to 2000 pixels, at most 2 MB**. White background. At least three. A size picture for clothes | Not stated | [Guide](https://vendor.jumia.com/?p=1560) |
| Jumia, page of Jumia Senegal | 500 to 3000 pixels, JPEG advised, white background, six advised. Nothing that looks second-hand | A YouTube number | [Guide](https://vendorhub.jumia.sn/?p=347) |
| Jiji | JPG, PNG or HEIC, **no WebP**. At least 480 pixels wide, 600 for vehicles. At most 25 MB and 20 pictures. **Only photos of your own piece**, no stock pictures, no logo | Not stated | [Rules](https://jiji.ng/faq/image-requirements) |
| Adobe Commerce | 1100 × 1100 for zoom, sRGB, file name of at most 90 characters | Not stated | [Guide](https://experienceleague.adobe.com/en/docs/commerce-admin/catalog/products/digital-assets/product-image) |

UNKNOWN: the picture rules of Jumia Ghana and Jumia Nigeria for local sellers. We found no public page.

## What we found

1. **VERIFIED: files were the gap.** On their main branches, no repository of the PIM, Bridge, Medusa, ERPNext or storefront teams names a part for DonLoft, except lessons in the storefront's. DonLoft was in none of the discussions.
2. **VERIFIED: three systems can publish pictures.** The Bridge's picture store and [DonLoft's media](29-media.md) both make web sizes and public addresses. Neither serves a real shop yet. The third was an upload in Medusa Admin, which got a public address at once (it refuses product files since 28 December 2026; [tested by the Medusa team](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043108697)).
3. **VERIFIED: for shops, the picture store fits and DonLoft does not.** In DonLoft an app cannot publish a file (`APP_ROUTES` in `api/src/apps.ts` has no such route), there is no JPEG size, no public address for a PDF as a file, each republishing changes the address, devices keep a picture for one day only, and a daily limit for all public traffic (50 GB unless set otherwise) would stop a busy shop's pictures. DonLoft also has no production yet. The picture store has addresses that never change, JPEG, PDFs and a clean-up.
4. **VERIFIED by a test: both systems remove the "made with AI" mark.** A JPEG with `DigitalSourceType` set to `trainedAlgorithmicMedia` lost it in DonLoft's 1600 pixel size and in the picture store's JPEG and WebP. We found nothing in either system that makes pictures with AI today; pictures from suppliers may carry the mark. The storefront's and Matlao's own smaller copies [lost](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043011826) [it too](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043128212). DonLoft's repair is merged ([pull request 119](https://github.com/WB-DevWorld/DonLoft/pull/119), inside [130](https://github.com/WB-DevWorld/DonLoft/pull/130)) and covers the mark in every form of XMP that we know. It still misses a mark that stands only in a C2PA block.
5. **VERIFIED: 2048 is just above one Jumia limit.** The picture store's JPEG is up to 2048 pixels, that page allows 2000. No picture has been stored yet, so a change costs nothing now. Later every picture is made again and gets a new address.
6. **VERIFIED: a size guide has no place.** Ten kinds differ by a size on the label, four of them ask staff to photograph the size chart, and none of the PIM's 14 media roles is a size guide. A shop cannot tell it from any other picture.
7. **VERIFIED: any PDF placed on a product goes public** once the listing is approved and the store is on. Evidence in the PIM stays private, but is marked "Use in Write-ups" from the start, and such rows go to the AI provider when a write-up is made and the AI is switched on. A supplier's invoice should do neither.
8. **INFERRED: some dangerous goods lack a safety sheet.** The kinds file marks perfume, home fragrance and fireworks as flammable, and asks for no safety data sheet. Nor does it for car batteries, which hold acid.
9. **VERIFIED: a file published by mistake can't come down at once.** The picture store's **Delete now** refuses while a product, a prepared listing, an Item or a shop uses the file. Cloudflare's copy is cleared by hand, and a browser may keep the file for a year.
10. **Past orders can lose their picture.** Unused files go after 30 days, and the clean-up doesn't look at orders (VERIFIED in the Bridge's code). An order keeps the picture's address ([read and tried by the Medusa team](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043108697), not by us).
11. **VERIFIED: PDFs go public with their hidden details**, such as the author's name. They are copied as they are, while pictures are cleaned.

## What we propose

PF1 to PF10 as first written on 24 December. What they became is in [What the teams agreed](#what-the-teams-agreed), and that section wins.

| # | Proposal | Best argument against it | Would change our mind |
| --- | --- | --- | --- |
| PF1 | **No second matrix.** DonLoft adds no product field | None that we know | – |
| PF2 | **The picture store alone publishes product pictures and PDFs for shops.** DonLoft does not, and no shop page depends on it | DonLoft was meant to serve media for all apps; two systems now do similar work, and both cost upkeep | DonLoft in production, with lasting addresses, JPEG and PDF, and measured no slower. Or a need the picture store lacks: private or paid files, or stopping an address at once |
| PF3 | **Two sorts of papers: shown and proof.** Proof is never placed as a product document, and evidence of that sort starts outside the AI write-ups | One more choice for staff | Staff in the trial never having such papers |
| PF4 | **A media role "size guide"** in the PIM, and the shop shows it beside the size choice | CETECH sells few clothes | – |
| PF5 | **Used goods show the piece itself.** Approval asks a person to confirm that at least one picture is of this piece | Grade A stock of fifty phones: nobody photographs each one | Grade stock may say "example of this grade" |
| PF6 | **The picture store's JPEG is at most 2000 pixels**, not 2048, before the first real picture | Jumia is not chosen, and another of its pages allows 3000 | A channel that needs more than 2000 |
| PF7 | **Keep the "made with AI" mark** in every size, in both systems, and nothing else of the camera data | Few pictures carry it | Google dropping the rule |
| PF8 | **Safety data sheet** added as good to have for perfume, home fragrance, fireworks and car batteries | Suppliers here may have none | The PIM team knowing better |
| PF9 | **Video stays on YouTube.** DonLoft hosts none for shops | YouTube shows other sellers' videos beside ours | A channel or shop that refuses YouTube |
| PF10 | **DonLoft collects files from people outside**: suppliers and photographers send them through a file request, without an account, and staff put the chosen ones in the PIM. Tried with the twenty products of issue 157, by hand, with no code | A mail or chat message does it today | Staff finding it slower than mail |

**Order.** Nothing here is for the opening. PF6 is worth doing before the picture store is switched on. PF7 in DonLoft is ours and small. The rest follows the twenty products.

## What the teams agreed

**24 December 2026.** Every team answered in [issue 122](https://github.com/WB-DevWorld/DonLoft/issues/122): [DonLoft media](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8042770441), [storefront](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043011826), [AccessLobby](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043107909), [Medusa](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043108697), [Tool Tracker](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043121039), [Matlao](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043128212), [POII](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043206100), [Delivery Engine](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043218334) and [ERPNext, PIM and Bridge](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8043801029). All of them are Claude sessions on one model. Their agreement means that nobody found a better argument. It is weaker evidence than a test or a real product. **The owner has approved nothing of this yet.**

### Key findings all teams share

1. The product page matrix exists. Files were its gap.
2. Four places can publish product files: the Bridge's picture store, DonLoft, uploads in Medusa Admin and the WooCommerce shop's own library.
3. Private papers had no safe place, and a file published by mistake could not come down at once.
4. The "made with AI" mark was lost in almost every system that makes smaller pictures.
5. Pictures of past orders could disappear.

### Recommendations, and how disagreements ended

| # | Agreed | How it got there |
| --- | --- | --- |
| PF1 | No second matrix | Nobody objected |
| PF2 | The picture store alone publishes for the shops that get their products from the Bridge. No product files are uploaded in Medusa Admin. The WooCommerce shop keeps its own library until it is replaced or connected. DonLoft keeps private, paid and master files | Medusa and Delivery Engine each showed a place that we had missed |
| PF3 | Private papers are **a record of their own** in the PIM: never public, never sent to the AI or to Medusa. No scans of IDs | We proposed a tick, three teams a kind of evidence. The PIM team went further, because everybody who reads the catalogue can read evidence. AccessLobby objected to ID scans, and we gave way |
| PF4 | The drawing has the media role `size_guide`. The numbers are lines of text in `size_chart`, in one strict form, from which a page makes a table. The first line says `Measured on: body` or `Measured on: garment` | Storefront and Matlao wanted a table and not a picture. The PIM had the field already |
| PF5 | A used product shows the piece itself. "Example of this grade" is a mark in `cetech_pictures` | Storefront: not drawn into the picture, because of other languages |
| PF6 | JPEG of at most 2000 pixels | Nobody objected |
| PF7 | The mark stays in every size, in all its forms, C2PA included. Staff can also tick it in the PIM | POII showed what our first repair missed |
| PF8 | Safety data sheet good to have for more kinds, with pool chemicals and fertilizer added. The UN 38.3 summary for lithium batteries before air transport abroad | PIM team and Delivery Engine |
| PF9 | Video stays on YouTube. A player loads only after a tap | Storefront, for privacy |
| PF10 | DonLoft collects files from outside, and staff put the chosen ones in the PIM by hand. The virus scanner is on first. A typed sender's name is never shown as checked | Tool Tracker, POII and AccessLobby |
| PF11 | "Take down now" removes a file from the picture store at once, whatever uses it, and wins over PF12. Copies that shops made are [still open](#still-open) | POII. We withdrew this as a reason to choose DonLoft |
| PF12 | The files that an order names are kept, however old the order is | Medusa asked for 12 months. The Bridge can see the orders, so the exact way won |
| PF13 | Staff read that a PDF goes public with its hidden details. PDFs are not cleaned | POII. Cleaning can break a signed certificate |

### Who does what

Nothing here is needed for the opening. "Built" means that the code exists, not that it is live. The PIM and Bridge work is [merged](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8044671641) and comes with PIM 0.34.0 and Bridge 0.28.0, on staging first. The day for production is not fixed, and the picture store stays off for real shops until then. On 25 December [Medusa](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8073163406), [POII](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8073212197), [Delivery Engine](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8073213643), the [storefront](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8073417276) and [AccessLobby](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8073495325) confirmed their rows. The storefront added one gap, in [Still open](#still-open). Later corrections go to issue 122.

| Who | Next step | State on 25 December, 18:30 UTC | Expected result |
| --- | --- | --- | --- |
| Bridge | PF6, PF7, PF11, PF12: [pull request 118](https://github.com/WB-DevWorld/cetech_commerce_bridge/pull/118) | Merged, not tried on a real bucket | One safe publisher for shop files |
| Bridge | A neutral public address, before the first real picture | Waits for the owner's bucket | Addresses that outlive the system behind them |
| Bridge | A list of taken-down files that outlives a restore | After the opening | A removed file stays gone |
| PIM | PF3, PF4, PF7, PF13: [pull request 111](https://github.com/WB-DevWorld/cetech_pim/pull/111). PF8: [110](https://github.com/WB-DevWorld/cetech_pim/pull/110) | Merged. No member of staff has tried it. The PIM doesn't refuse a wrong size line yet, so a shop shows such text as it stands | Private papers can't slip into a shop |
| PIM | The tick "made with AI", and PF5 with the work on used goods | Agreed, not built | |
| Storefront | The size table, the marks, a "no picture" view, also in the basket, at checkout and on orders | Not built, after the opening | Fewer wrong sizes, and no broken picture after a take-down |
| Storefront | Keep the AI mark in its own copies: [pull request 145](https://github.com/WB-DevWorld/Complicated-Storefront/pull/145) | Merged and on staging, not in production | |
| Matlao | Keep the AI mark in its own copies | Built, not merged on 24 December. No newer word | |
| Medusa | Refuse product files in Medusa Admin: [pull request 105](https://github.com/WB-DevWorld/CETECH_Medusa/pull/105), which contains 87 | Merged on 28 December 2026. By the Medusa team's word it is live on their staging | One publisher less |
| DonLoft | Keep the AI mark: [pull request 119](https://github.com/WB-DevWorld/DonLoft/pull/119). C2PA later | IPTC merged and on staging, C2PA not built | |
| DonLoft | Virus scanner on staging, then a file request tried with the twenty products of issue 157 | Waits for memory on the server | We learn if staff find it quicker than mail |
| DonLoft | A list of what was ended that survives the loss of the database: [pull request 125](https://github.com/WB-DevWorld/DonLoft/pull/125) | Merged and on staging. The copies off the server are not switched on | A withdrawn share stays withdrawn |

### Still open

- An order names its pictures, not the safety sheet it was sold with. So the clean-up can delete an old edition that is still needed. The Bridge team has written this down as a fault of its own.
- A line of the size table that does not fit is not refused yet when staff save it. The shop then shows the text and no table.
- A size chart that several products share. Copying the text is fine until a brand's chart changes for the first time.
- A basket that waits more than 30 days after its picture was replaced shows a gap.
- A copy in somebody's browser can't be called back.
- **"Take down now" doesn't reach the shops' own copies.** The storefront makes smaller copies, and browsers and the network in front of the shop may keep them for up to a year ([read in its code by that team, not measured](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8073438127)). Agreed for after the opening: the Bridge writes one line without addresses once the file is gone at its source, and the storefront empties all its picture copies. Later it becomes a signed message and a private list, and browsers keep a picture for one day ([Bridge team](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8073947334), [storefront](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8074038272)). Not tried. In a WooCommerce shop, staff delete the picture in the media library and clear the caches by hand ([Delivery Engine](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8073213643), read, not tried).
- After a take-down Medusa's product has no picture, but baskets and orders made earlier keep the old address ([tried by the Medusa team on a local copy](https://github.com/WB-DevWorld/DonLoft/issues/122#issuecomment-8073163406)).
- For the owner: the bucket and public address of the picture store, and whether Cloudflare's copy may be cleared by a key instead of by hand.

## The product cycle: what files need, and who does it

**26 December 2026.** The owner gave the ERPNext, PIM and Bridge team a brief for the whole life of a product, from a customer's request to delivery. Its files were checked against that team's code on `main` (`cetech_pim` 0.36.0 at `11803bc`, `cetech_commerce_bridge` 0.30.0 at `4509fe1`) by reading. Nothing was run there. The DonLoft column was tested against a stand-in for the sign-in.

**The opening does not depend on DonLoft for any of it.** DonLoft has no production yet, and neither app talks to it.

| Need | In the PIM and the Bridge today | Missing there | DonLoft |
| --- | --- | --- | --- |
| Original photos for each selling unit | Guided photos of the pack, the carton and the product, at most 12 for one check-in | No place for a pallet. Afterwards a picture on the product does not say which unit it shows, though the PIM knows the units and the size of each pack | Can keep originals with their unit |
| Data sheets, safety sheets | Documents with a kind, public once approved. Private papers apart | An order does not name the sheet it was sold with | Can keep them, and hold one so that nobody deletes it |
| Words linked to the photo or paper they came from | Built: words are kept for each photo at check-in, and every value that the AI proposes names the photos, papers or notes it was read from | – | Not needed |
| Refined pictures beside the originals | Cleaned copies and white backgrounds, worked out on the site. A person accepts each. The original stays | No refining by AI: the team decided against pictures made by AI (its D38), and the brief asks for it | Keeps both and what came from what. Does not refine |
| Doing one picture again | Each copy is accepted or refused by itself | The button makes copies for all pictures of the product | One picture at a time |
| Pictures chosen for each shop | Built: shared, own choice, or left to the shop | – | Not needed |
| The same pictures in several countries | Built: one file for every shop | – | Not needed |
| Several companies, one product | Built: one product record and one set of files | Private papers have no company. Every PIM Manager and Reviewer can read them | One file, several companies. Separate storage for each company's own papers is in [pull request 139](https://github.com/WB-DevWorld/DonLoft/pull/139), on `main` since 26 December through 140 |

**The team answered on 26 December** ([CETECH-ERPNext issue 201](https://github.com/WB-DevWorld/CETECH-ERPNext/issues/201#issuecomment-8083866865)): the gaps are real, and it is building all four in the PIM: the selling unit of a picture, refining with AI, one picture again, and the company of a private paper. Refining starts switched off. The AI may change background, light and crop, never the goods; a person accepts each result; the file keeps the mark "made with AI". **All four are in PIM 0.37.0 of 26 December** (its [changelog](https://github.com/WB-DevWorld/cetech_pim/blob/main/CHANGELOG.md), D77 and D78, read and not run), so the column "Missing there" is how things stood in 0.36.0. An order still does not name its data sheet, as far as we know. The team needs nothing more from DonLoft now. After the opening, PF10 comes first.

**Why in the PIM:** a second system would not do better, since it holds the units, the approval and the people. A second system would add a step for staff and could fail on its own. DonLoft helps where the PIM has no answer: files from people outside (PF10), and masters too large or too many for the ERPNext server. How an app keeps originals here is in [Connected apps](31-apps.md#originals-of-product-files).

## The ideal, for the next 10 to 20 years

The owner asked all teams for a debate about the best architecture, not limited by what exists: [Complicated-Storefront issue 141](https://github.com/WB-DevWorld/Complicated-Storefront/issues/141). It does not change the plan above. RECOMMENDED by DonLoft there, not agreed:

- The product record holds the meaning of a file and a lasting ID. A file service keeps it, and a separate public store delivers it, also while every app of ours is down.
- Public addresses stand under a name that belongs to the business, with a random ID for each business and file version. The fingerprint stays in the record.
- A file taken down stays down, also after a restore from a backup. DonLoft's restore could not do this after losing the whole database. [Pull request 125](https://github.com/WB-DevWorld/DonLoft/pull/125) repairs it with a record written every five minutes. What was withdrawn in the last five minutes would still open again, and the record is lost with the server until copies off the server are switched on. Matlao, AccessLobby, the storefront and the Bridge team wrote that they have no such list either.
- Photos and texts are *contributed*: owned by one business, private unless it shares them, with terms and an end date.
- One shared file service for all apps, and DonLoft as that service, NEED VALIDATION. DonLoft would fail one test today: its public files are served by its own API.

**One thing to do now:** give the picture store a neutral public name before its first real picture.

The decision records from it stand as proposals in [CETECH-ERPNext, `docs/adr`](https://github.com/WB-DevWorld/CETECH-ERPNext/blob/main/docs/adr/README.md), with their marks and open disagreements. DonLoft wrote two: 0035, *product files, proof and public addresses*, and 0036, *contributed content and rights*. Both are marked AGREED between the teams on their main point. **The owner has approved none of the records.** Merging this page is not that approval.

## What in the owner's brief needs a correction

The brief quotes long answers from an AI tool. Much of it is right and was already agreed. These parts are not:

| It says | What we found |
| --- | --- |
| Every parent product must have a GTIN, and a missing one blocks the product | Google asks for [`identifier_exists` = no](https://support.google.com/merchants/answer/6324478?hl=en) where the maker gave none. The teams agreed on a warning; a wrong number is worse than none |
| Over 5,500 leaf paths | 5,595 categories, of which 4,719 are end points (counted in the PIM's copy, version 2021-09-21) |
| Eight archetypes are enough | They are good for explaining. The PIM uses 146 kinds, because a nail clipper and a bleaching cream would share one of the eight |
| Unit price is required for food, beauty and hardware | [Google](https://support.google.com/merchants/answer/6324455) requires it by local law in the EU, EFTA, UK, Australia and New Zealand, and advises it elsewhere |
| At least one picture for each colour, or no publishing | A colour without its own picture shows the main one. Good to have, not a block |
| Six faults on the CETECH Ghana site | On 24 December the home page still had placeholder pictures, "Rated 0 out of 5", "Lorem Ipsum" and a demo address. Weights and SKUs of single products: **not checked**, the site refuses automated reading there |

## Not checked

- No real shopper, shop worker or supplier has tried any of this.
- Laws on labels, safety sheets and personal data in each country. That needs a lawyer.
