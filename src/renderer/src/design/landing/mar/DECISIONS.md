# Decisions

Open questions from the design-system kickoff with Pablo (2026-10-26) and
where each one stands. "In Mar" says whether it is already in the prototype
("Tweak": in the Prototype menu, to compare).

| #   | Question                                                        | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Status   | In Mar                              |
| --- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- | ----------------------------------- |
| 1   | Keep the glass / translucent style?                             | No glass borders. Transparency only over imagery and overlays (chips, scrims, the prompt bar). Surfaces are white at low opacity.                                                                                                                                                                                                                                                                                                                                  | Proposed | Not yet                             |
| 2   | Colour or black and white?                                      | Neutral UI, imagery leads. White primary (one per screen). Colour only for status (running, update, error) and progress. Brand colour only in moments (installer, first run, empty states).                                                                                                                                                                                                                                                                        | Proposed | Not yet                             |
| 3   | Themes                                                          | Light and dark only; no branded purple theme for now.                                                                                                                                                                                                                                                                                                                                                                                                              | Decided  | —                                   |
| 4   | Workflow tabs: top bar in the app, one level lower in a browser | Proposed: the title bar holds only tabs (Home as an icon, one per open workflow and app), where things run and the agent on the right; Create and Build both named. Browser: not yet.                                                                                                                                                                                                                                                                              | Proposed | Tweak                               |
| 5   | Agent blends into the canvas                                    | Open. Direction: the agent is its own panel that pushes the canvas, told apart by place, not colour.                                                                                                                                                                                                                                                                                                                                                               | Open     |                                     |
| 6   | Two homes (ComfyUI from Git / Cloud has none)                   | Open. See Figma "IA · Unified".                                                                                                                                                                                                                                                                                                                                                                                                                                    | Open     |                                     |
| 7   | Install and first-run flow                                      | Proposed: one Set up screen with the checks already run, then install; pick a workflow during the wait; Continue in background and Cancel install apart; ComfyUI opens before models finish; New Instance lists every way in. Look: the Home's latent bloom is the setup's stage (the detected Mac on Set up; during the install it resolves into the picked workflow's image), checks as tiles, phases as a stepper. Audit: Desktop Onboarding Proposal artifact. | Proposed | Tweak (UI Playground › Local setup) |
| 8   | Contrast on weaker monitors                                     | Open. Define 4–5 surface and text levels with measured contrast (`pnpm design:contrast`).                                                                                                                                                                                                                                                                                                                                                                          | Open     |                                     |
| 9   | Spaces vs Projects                                              | Open (needs product, Ryan)                                                                                                                                                                                                                                                                                                                                                                                                                                         | Open     |                                     |
| 10  | Reduce tokens                                                   | Later, with Pablo's token tool                                                                                                                                                                                                                                                                                                                                                                                                                                     | Later    |                                     |

## How decisions land

Decided items go straight into the New UI; Proposed ones are there to
try. Scope follows the milestones (see below).

## One design for every milestone

The New UI is no longer a proposal next to Pablo's: there is no Proposal switch,
and picking a milestone no longer changes the look. Milestones decide what is
there; `mar/` decides how it looks.

- Milestone 0 stays Desktop as it ships, so nothing here touches it (`can.design`).
- Milestone 1 keeps today's dashboard layout, drawn with Home's spotlight, the
  row cards and the toolbars' search field.
- Features follow the same milestones Pablo's pages used: stars and ⌘K from
  Explore, Deployments and Logs from Builder, making apps from Agent. Before
  Agent an app opens as the app, in its tab.
- Explore leads with apps (use cases to run, with an Add button from Explore &
  Learn), and added apps sit in My apps.
- Off the UI Playground, since only Pablo's designs used them: Proposal, Navigation
  › Original, Mode switch › Pill, Build navigation › Current. Off the Prototype
  menu: Customize, only his Agent read it. From Pablo became Nav options.

## Builds milestone: design asks for Ben (2026-11-05)

The Builds milestone now follows `bl/desktop-as-a-platform`: Desktop's build
tabs (Update, Startup Args, Snapshots, Storage, Terminal, About), the header
button with Window options and More, every list state, the list's menu and
right-click, and the sidebar's Builds and Tools. Where the prototype keeps a
different choice, it is a design ask:

| #   | Ask                                                                      | Why                                                                                                          |
| --- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| B1  | Builds as one-line rows, not a card grid                                 | Names, state and the one action line up; more builds fit before scrolling.                                   |
| B2  | Start stays the action when an update is waiting; Update is a chip       | Many people keep a build as it is (Pablo). Desktop swaps the button for Update and shrinks Start to an icon. |
| B3  | The action says where it runs: "Start on this computer", "Open on Cloud" | Desktop says only Start / Open; where it runs is otherwise a small icon.                                     |
| B4  | A problem's way out on the row: Locate, Retry install, Finish uninstall  | Desktop shows the red label only; the fix lives in the menu or the build page.                               |
| B5  | Greyed menu items explain themselves in a line at the menu's foot        | Desktop puts "Stop the running instance first." in a tooltip on each greyed item.                            |
| B6  | Startup Args opens on the flag builder, raw arguments on top             | Desktop shows a raw text field and the builder one click away.                                               |

Past the Builds milestone, UI Playground › Sync with previous versions (Off by
default) keeps what Builds can do without changing the later design: a Settings
page per build with Desktop's tabs, opened from More and the Update chip; the
list's problem states on the cards; Remote builds. Migrate stays in Builds.

Builds is one-line rows in every milestone, past Builds too (B1). The other
card looks are gone; UI Playground › Builds view keeps Photos in case the last
things made on a build can be shown later.

Sidebar build counts (the number beside each build) show only from the
milestone where a build lists its workflows (7 · Recents & Assets, its
Workflows tab). Before that a build has no workflows to count. (Design
crit, 2026-11-12.)

## Home build tiles, one build menu, the logs window (2026-11-15)

As shipped in Desktop:

- **Tiles stack when narrow.** Home's builds go up to three across, two below 56rem, one per row below 40rem (the 800px window); every tile keeps one height (`build/BuildTile.vue`).
- **A tile in progress is a tile.** Starting or installing: "Starting ComfyUI · 5%" / "Installing ComfyUI · 40%", the name, `ComfyUI <version>`, a bar along the bottom; no buttons, a click opens its logs.
- **One build menu.** ⋯ on hover or focus, a right-click on the tile and on its sidebar row open the same lines (`build/buildMenu.ts`): what you can do now, Open in new window, the rest greyed when it can't run, Uninstall last, asking inside the menu.
- **The logs window.** Steps in words (Start ComfyUI … Start server; Download, Extract, Set up environment, Get ComfyUI vX), the log across the window under the steps, on its newest line and following it, no Cloud pitch (`setup/BuildProgress.vue`). The full-window install keeps its pitch.

## Catch-up with Desktop's main (2026-11-18)

What merged on Comfy-Org/Comfy-Desktop `main` from 2026-11-14 to 2026-11-18,
by anyone, and what the prototype does now. Open drafts are not followed
until they merge.

- **#2062 Build Overview.** Overview opens the build page, the facts as cards in place of Update and About (`build/BuildOverviewCards.vue`). Added.
- **#2198 Storage second.** Build tabs: Overview, Storage, Startup arguments, Snapshots, Terminal. Updated.
- **#2163 The whole card starts the build.** Home tiles and Builds rows have no Start or Update button: a click starts, opens or shows logs, the hint says which; Update is a grey note. Supersedes asks B2, B3 and B4 above. Updated.
- **#2128 One build menu.** Start, Auto start, the rest, Uninstall last; running: View logs (the build's Terminal), Restart, Stop. Matched.
- **#2147 Every build in its own window.** No Open in new window in the build menu; on the build page a running build is Switch, its caret holds only Stop. Updated.
- **#2174 Upload build.** Signed in, the build menu has Upload build after Restore snapshot. Added.
- **#2179 Copy pass.** Start, build (not instance), sentence case, no em dashes, "Stop the running build first.", Startup arguments. Updated.
- **#2180 New build tile.** With no local build, Home's builds row ends in a New build tile. Added.
- **#2177 Page right-click.** A page in the sidebar right-clicks to Open in new window (`shell/pageMenu.ts`). Added.
- **#2178 Title bar ☰.** Desktop window: Performance tests and Benchmarks only. Build window keeps its longer menu. Updated.
- **#2138 Desktop Settings in the sidebar.** Not added yet: M2's sidebar foot is Pablo's `parts/WorkspaceMenu.vue`; needs a small hook there, to ask.
- **#2175 Desktop Settings › Folders.** Default install location, one Shared folders list, Add models folder. Added.
- **#2176 Set up copy.** "The best settings for your <GPU> are picked. Change any you like.", compact Change setup (`setup/SetupPick.vue`). Updated.
- **#2133 No starter workflow step.** Set up installs what it shows; the Workflow step is gone from every scope. Updated.
- **#2182 Wordmark opening.** Already matched.
- **AppSidebar build percent.** The sidebar row shows the percent of an install or uninstall, not of a start. Updated.
- **#2159, #2146 Title bar.** Middle left empty, Home button, ☰ on the right. Already matched.
- **Apps (Vinh): #2157, #2156, #2202, #2135.** Not changed here; gaps noted for Vinh.
- **Assets (Jaeone): #2204, #2197, #2155, #2143, #2140.** Not changed.
- **#2164 Desktop update in the sidebar.** Not added: main shows it in blue, and the prototype has no blue; to decide with Mar.
- **#2166 Credit balance, #2160 workspace menu.** The prototype already has credits and the workspace at the sidebar's foot.

Pending, not in main (open drafts, not in the prototype): #2181 build picker, #2210 page titles at display size, #2213 live logs window, #2214 sidebar fold (already matched), #2215 Open and Export snapshot on the build page, #2216 update progress on the build, #2217 Folders tab top-down, and the downloads popup proposal.

The prototype has no blue: Run and Resume are white, value fills and status chips grey (see UI-RULES › Buttons and actions).

## Week of 2026-11-24: onboarding, Create, Home and edge cases

Mar's decisions from 2026-11-23 to 2026-11-27. Where two contradict, the
later one stands and the earlier one is left out. Milestone 13 is the
internal `m=8.5`. "Tweak" means it is in the UI Playground to compare.

### How we work

- **New ideas go in as tweaks**, never over what is there. Don't move or restyle controls nobody asked to change.
- **Reuse before inventing:** the prototype's design system first, then Desktop's main and prod, then shadcn. No new primitives.
- **Follow prod when unsure:** where the prototype added behaviour prod doesn't have, it goes, unless it clearly helps.
- **Figma and FigJam are in English.** The FigJam flows show the happy path only, the edge cases sit apart, and each edge case shows one solution: the best one.
- **PRs to Desktop are small** and only use what the backend already has. A visual PR needs before/after screenshots. Vinh (vqt123) reviews.

### Milestones

- **Milestone 7 is Recents & Assets.** Learn moves to milestone 8.
- **Milestone 13** is the onboarding milestone. It has no Search in the sidebar; ⌘K still opens search.
- **Explore** has two tabs only: Apps and Workflows.

### Home (milestone 13)

- **Default layout:** "Recents first", with the smart search under the title, then Recently used, then Explore. The Home banner is hidden.
- **Explore strip:** Explore uses main's card interaction: the arrow in the corner, and the title and subtitle on hover.
  - The header reads "EXPLORE ›" and opens Explore on the tab that is showing.
  - Workflows | Apps is the segmented control, with Workflows first and picked by default.
  - Headers have no background; the text and arrow carry the highlight.
- **Sliders:** no fade at the sides, and they cut where the other sliders cut. Rounded cards keep their corners. Arrows follow one rule everywhere.
- **Recently used** shows the generic workflow thumbnail, plus a small local or Cloud icon before the build name.
  - Section titles are uppercase.
  - A recent opens straight into its ComfyUI tab, with no modal.
- **Workflow covers:** default to the canvas cover in milestone 13.
- **Spacing:** the blocks breathe (14px above the search, 24px below). Templates start 32px below the search.
- **Removed ideas:** the Home ideas tweaks and the Explore switch styles are gone.

### Search, Create and the blank canvas

- **One smart search:** the same component on Home and in Create.
  - It describes or searches ("Describe what you want to make, or search templates and apps").
  - It has a faint border and no shadow.
  - It is not focused on open.
- **Agent:** sending to the agent opens its panel at full height on the right. The canvas, toolbars and Run move left, and nothing is covered.
- **No-match results:** Ask the agent is a polished row under the results. "Also try" follows.
- **Simon's search data (on by default; the Tweak turns it off to compare):** Home search keeps our drop-down rows, but each row carries what Simon's engine returns (Comfy-Org/Comfy-Desktop#2203): the category, then what it needs ("Upscale · Needs 17.7 GB · Needs an image"), Partner and "Sign in to use", and "N% match" only on weak matches (5–30%). While the engine answers, the drop-down shows "Finding templates…". Results are grouped under small headers: the best match on top, then Recent (yours, up to 2), Workflows (up to 4) and Apps (up to 2); an empty group is hidden. Never empty: with no match it lists the closest workflows with their match figure. Ask the agent is the last row, after See all results. Enter picks the first row, as agreed in the #epd-desktop thread; since the list is never empty, it never lands on the empty canvas. The wait is 200 ms, Simon's target. The drop-down reads like our menus: 6px padding, 8px rows, sentence-case group labels, the divider edge to edge, and the match figure at the end of the details line. A separate Tweak (Ask the agent row) hides the agent row. The same search runs on Create's empty page ("What do you want to make?"). The field says what it does: "Search workflows and apps" with a magnifier, or "…, or ask the agent" with the agent icon when the agent row is on. See all results opens Explore's templates with the search. Next: a PR on Simon's branch that changes only his UI to match.
- **Create's default is V15** ("Canvas start"). V16 stays as an option: smart search, a centred title, no tabs, and a template band.
  - Create has no × of its own; it closes from its tab. Esc still closes it.
  - The dot grid fades out at the edges, sides included, and also while a graph preview shows.
  - Exiting a graph preview is easy: a pill with Open and ✕.
- **Template cards:** picking a template, from a tile, a search result or the best match, opens the template modal. Graph on hover is a tweak, off by default.
- **Blank canvas:**
  - The card is a dashed outline with a soft fill, a step lighter on hover.
  - It opens an empty canvas.
  - The node and template search panel ("Search nodes and templates") is a tweak.

### Template modal

- **Readiness lives in the modal,** never on thumbnails or cards: "Ready", "Needs X GB", "Runs on Cloud".
- **Missing models are shown before opening.** The button says "Download and open", or "Open" when nothing is missing.
  - Recents, Open workflow and dropped files open directly. If something is missing there, ComfyUI's missing-models dialog appears, as in prod.
- **Templates never run by themselves.** ComfyUI opens with the template loaded, Run is highlighted once, and "Press Run…" shows. The first-result card is gone, as in prod.
- **No ratings or stars on workflows.**
- **Under exploration as tweaks:**
  - Template details: **Checklist is the default** (Runs on and models as rows with a status icon, one fix as the primary; no first-result row, main has no such data). Current, Compact, Split and Tabs stay as options.
  - Template feed: Off (default), Feed, and Strip.
- **Can't-run cases:** the Playground has a "Can't-run case" select. Picking a case turns the edge case off.
- Inside ComfyUI, the template detail uses the same Checklist.
- ComfyUI's Templates modal uses the **Home look by default** (tweak `comfyTpl`, Current stays as an option). The Home look keeps the detail as a second level, uses Explore's toolbar search and an 18px modal title. The big-modal option (Desktop's template modal over the canvas) was dropped.

### Edge cases (Playground › Edge case, share key `edge`)

Each problem is stated once, with one way out.

- **E1 · Offline at first launch:** one grey bar with the offline note and Try again inside it, with padding around the button; the install retries on its own once back online.
- **E2 · Download fails:** Try again. The Cloud button says what happens next: Log in to run on Cloud, Get credits, or Pick another build.
- **E3 · Disk full:** one warning card, "Not enough space · Needs N GB more".
  - Choose another drive is the primary; Free up space opens the list of models to remove inside the card.
  - Once there's room, the card turns green and Try again comes back.
- **E5 · Start fails twice:** Repair build (primary), Restart, Copy error report, Open Terminal, Back to Home.
- **E6 · Models that can't download:** the missing-models dialog has two groups, "Downloads automatically · N GB" and "Needs you".
  - Each model in "Needs you" has Find it (Civitai, Hugging Face) and I have it.
  - The dialog closes with Open anyway or Download N GB, and the missing node shows in red on the canvas.
- **E9 · Install fails:** a plain reason, Try again, and Use Cloud instead.
- **E10 · This computer can't run models locally:** setup says so before installing. Use Comfy Cloud is the primary, Install anyway the secondary.
- **E11 · No Cloud credits:** Get credits opens the credits sheet.
- **E12 · Login fails:** an error toast, "Couldn't log in", with Try again. Closing it continues without an account.
- **Credits:** buying credits is only shown to a new user with no subscription: account, permissions, then credits, all in the browser. Returning users never see a top-up.

### Feedback, dialogs and type

- **One toast:** Mar's toast, top right under the title bar.
  - It comes in tones: red when something failed, orange to take care, green when it went well, neutral otherwise.
  - It has at most one action, and the × closes it.
  - The AI agent nudge and the login failure use it too. The nudge sits below the canvas's Run toolbar. Whether every toast should drop below it on a canvas is still open.
- **Modals:** the round × sits outside the card. A modal footer keeps its line.
- **Asset details:** the × stays beside More, as it was.
- **Modal titles** are 18px semibold (`text-lg`; was `text-subtitle` before the prototype moved to the shared scale, see Type scale). shadcn is the reference for components, but type sizes always come from our scale.
- **Sidebar motion** follows Desktop's main.
- **Version shown:** the starting screen shows the ComfyUI version setup installed (v0.42.4).

## Milestones 13 and 14 split (2026-12-01)

Superseded by M3 after the Dec 1 review, below.

Recent tweaks mixed two product versions. Each now has its own milestone, and the Sidebar and Recently used tweaks are gone (old `sidebar=` and `recents=` links still open).

- **Milestone 13** (`m=8.5`, the default): the sidebar is Home, Workflows, Apps, Assets, then Builds with its builds. Workflows and Apps are the template catalogs, Explore's two tabs split into two pages. Nothing of the person's own: no Recents on Home or in Create, no "Your workflows" in search, no workflows library. Links that opened Explore open Workflows or Apps.
- **Milestone 14** (`m=8.6`): the sidebar is Home, Explore (templates and apps together), then Library: Workflows (the person's own), Assets, Builds. Recents are back on Home, in Create and in search; their See all opens Library › Workflows. Everything else as Milestone 13.

## Versions M1, M2, M3 (2026-12-01)

The sidebar and Explore notes here are superseded by M3 after the Dec 1 review, below.

- **Renamed to M1/M2/M3 (2026-12-01)** to match the Linear roadmap and release tags (Linear project "DESK: Desktop as a Platform": Milestone 1 Nov 20, Milestone 2 Nov 30, Milestone 3 Dec 7, Milestone 4 Dec 14; tags v1.2.0 Nov 20, v1.2.3 Nov 30). Labels only: every `m=` value stays, so old links open the same version. The picker reads **M1 · v1.2.0 (Nov 20)** (`m=8.3`), **M2 · v1.2.3 (Nov 30)** (`m=8.4`), **M3 · Next (Dec 7)** (`m=8.6`, still the default) and Future vision (`m=10`). Under Other versions the numbered entries read Old 5 to Old 11 (the "(Milestone N)" suffixes are gone), and M13 (draft) is **Draft · templates-only Workflows/Apps** (`m=8.5`). Code flags keep their names (`can.v1`, `can.release`).
- Mapping for the notes below and older ones: V1 → M1, V2 → M2, V3 → M3; M13 (draft) → Draft; 5 to 11 → Old 5 to Old 11.

The milestone picker leads with V1, V2, V3 and Future vision; the remaining milestones (5 to 11 and M13) sit under a collapsible Other versions row in the same dropdown, closed by default and open when the current version is one of them. The dropdown ends with All prototype links, which opens the links page (`./design-index.html`, also served at `/links`) in a new tab. Classic dashboard (v1.1), 1 Design system, 2 Builds MVP, 3 Breadcrumb and 4 Home are gone from the picker (Mar, 2026-12-01): an old link or session with `m=0` to `m=4` opens V2 (`m=8.4`); the `m >= n` checks stay as they are.

- **V1 · First launch (Nov 20)**, now M1 · v1.2.0 (Nov 20) (`m=8.3`, flag `can.v1`): corrected again (Mar, 2026-12-01). V1 is the release of Friday 2026-11-20, the first launch of the new Desktop with Apps: v1.2.0 (tag `v1.2.0`, 6aeb2030a, 2026-11-20), not v1.2.2. v1.2.0 is the source of truth for V1, drawn in our design. Sidebar: Home, Apps, Assets (Apps sat behind the `desktop_apps_enabled` flag, already on for every install), then a BUILDS heading with an arrow and a + (New build) at its right, and the builds below it at full row size; no Create, no divider, no Workflows. The sign-in card reads "Sync and run on Comfy Cloud". Home: Open ComfyUI at its top right, a split button whose chevron ("Choose the build to open") picks the build the button opens rather than opening it; "Welcome. Let's create!", the apps only on the centred, rounded arc, See all apps, then Builds: a BUILDS label with an "All builds ›" link at its right and no +; the New build tile only when no build runs on this computer; cards read Ready. Apps page as V2. What v1.2.1 and v1.2.2 added after it, and V1 leaves out: Builds as a sidebar row like Home with its builds quieter below (#2325), the "Start on Comfy Cloud for free" sign-in line (#2362), Home's BUILDS › heading with a + and New build filling a free slot (#2377), build cards saying when they were last used (#2354), the app icon rail while an app is open (#2341) and the staff Development page (#2398). The value sits just below V2 so every `m >= n` check holds, and it counts as onboarding and as a release (`can.release`).
- **V2 · Release (Nov 30)**, now M2 · v1.2.3 (Nov 30) (`m=8.4`): the release of 2026-11-30, as main has it after #2478, drawn in our design. Since V1 it adds everything v1.2.1 and v1.2.2 brought (see V1), and the sidebar Create (#2431, #2473) in place of Home's Open ComfyUI, and the divider above Builds (#2473). Sidebar: Create (opens ComfyUI in a build, with the build list on its chevron), Home, Apps, Assets, then Builds with its builds. No Workflows row and no Workflows page (a link to it opens Home). Home: "Welcome. Let's create!", the Apps carousel only (no Workflows | Apps switch, no prompt, no Recents), then Builds. Apps ends with "Missing an app? Ask for an app".
- **V3 · Next**, now M3 · Next (Dec 7) (`m=8.6`, was Milestone 14): Home, Explore (templates and apps together, unified only in the sidebar), then Library: Workflows (the person's own), Assets, Builds. Recents on Home, in Create and in search, See all opens Library › Workflows. Home shows the templates as two carousels, Workflows then Apps (always two; the order is Playground › Home sections). The sidebar Create looks like V2's split button (`can.createSplit`), but its main half opens the Create screen ("What do you want to make?", blank canvas and search, with the Router search), as onboarding did (Mar, 2026-12-01, correcting the same day's "Create opens ComfyUI"); the collapsed rail's + does the same. The chevron ("Choose the build to open") still lists the builds and opens a blank workflow in the one picked. Only V1 and V2 open ComfyUI from the main half (`can.createOpensBuild`). The Create screen is also reached from Home's New workflow tiles, the title bar's new tab and `create` links. The collapsed rail matches main's AppSidebar, one divider only: V1 and V2 show it then the Builds icon (no build rows, no second hairline); V3 shows the LIBRARY header's hairline then Workflows, Assets, Builds.
- Home's carousel per version (Mar, 2026-12-01; the prototype follows this where main differs): V1 shows the apps only, on the centred, rounded arc. V2 shows the same arc with a Workflows | Apps switch over it, Workflows first; V2's sidebar keeps no Workflows row (#2478), so the Workflows side has no See all. V3 shows two full-width sliders, Workflows then Apps.
- V3's Explore holds Workflows and Apps as tabs, Workflows first and the default from the sidebar. On V3's Home the WORKFLOWS › and APPS › headings open Explore on that tab, with Explore lit in the sidebar.
- **Future vision** (`m=10`, was 12 · Agent): the Agent milestone as the fourth top entry, the value kept so old links open it. It has no Create | Build switch in the sidebar (`can.lensSwitch` is off for it alone); the agent is reached from Home's prompt and the title bar.
- **M13 (draft)**, now Draft · templates-only Workflows/Apps (`m=8.5`, under Other versions): Milestone 13 as it was, with the Workflows template page. Kept because main can turn catalog workflows back on in one line.
- Workflow cards on the Workflows pages (M13's page, V3's Explore › Workflows) keep the wide shape and the Apps row rhythm (3, 4 at the default size; even rows on a narrow window), with a pulsing placeholder while a cover loads (one retry after 1.5 s). The title and the filters share one row and wrap when narrow; a filter menu with more than 6 options gets a search field (#2479, DESK-762).

## Home sections tweak (2026-12-01)

V3 only. Playground › Home sections (on V3's Home) lists what V3's Home shows under the greeting, in order: Search, Recently used, Workflows, Apps, Builds. Drag a row by its grip (or focus it and press Alt+↑/↓) to move a section; its switch shows or hides it. The greeting stays on top. Recently used only shows when there is something in it, Builds never on Cloud. In V3 this is the only way to change the order or what shows, Builds included.

- Link: `homeSections=search,recents,workflows,apps,builds`, a hidden section prefixed with `-` (`homeSections=-search,recents,apps,workflows,builds`). Left out at the default; old links without it open the default; unknown names are dropped and missing ones added at the end.
- Deleted for good: the old Home layout (`homeLayout=` with Recents first or not; the key is reused by the Home layout tweak of 2026-12-11), Builds position (`buildsAt=`; Builds stays last) and Agent input (`agentInput=`, now Home sections › Search; M13 keeps the search shown). Old links still open.
- A tweak only shows in the Playground where it changes the version and page on screen. On Home: Home sections and Recents cover in V3 only; Home tour in V1, V2, V3; Explore (`exploreRows`) only in M13, default the switch; Apps and templates (`arcMix`) only in M13 and Milestones 6 to 12. V3's Workflows and Apps are always two sliders.

- **Default version (2026-12-01):** V3 · Next, now M3 · Next (Dec 7) (`m=8.6`), is the default when a link has no version.

## M3 after the Dec 1 review (2026-12-03)

What the prototype, the design system and UI-RULES.md now say. Where an
earlier note here disagrees, this one stands.

- **Versions:** M1 · First launch (v1.2.0, `m=8.3`), M2 · Production
  (v1.2.3, `m=8.4`), M3 · Latest (`m=8.6`, the default), M4 · Recents
  (`m=8.7`: M3 plus the person's own workflows). Future vision (`m=10`)
  stays in the prototype only; the design system covers M1 to M4.
- **Sidebar:** Home, Templates, Apps, then My work with Assets and Builds,
  Builds keeping its list of builds (team decision in #epd-desktop, option
  B; Comfy-Desktop#2532). M4 adds Workflows (the person's own) to My work. Collapsed, the
  caption is a thin line. No Settings at the foot by default. Explore and
  Library are gone; Library and Templates on top stay as Inspect options.
- **Home:** a Templates row, then an Apps row, each with See all, then
  Builds. Recently used (compact) is M4.
- **Templates page:** one Filters menu like Apps and Assets; cards carry
  the premium crown and a "Video · model" line, and the download size for
  local ones (Comfy-Desktop#2511).
- **Workflow details:** paused downloads, a muted signed-out line, one
  offline line. The same panel is used by ComfyUI's Templates dialog.
- **Title bar:** a build window names its build next to Home with its
  Cloud or laptop icon (Comfy-Desktop#2509, in review). The version pill
  is a prototype control.
- **Search:** results as you type, Enter picks the first, a footer with
  See all results on the left and Ask the agent on the right.
- **Create:** a New tab for every user; blank canvas is a link under the
  search; recent searches drop down from the empty field.
- **Builds:** cards as in production, New build + in the header, the
  build menu exactly as wide as the Open split button.
- **Names:** Templates for the catalog, Workflows for the person's own
  (M4, under My work); see Decided below.
- **Inspect:** the first-time "Tap Inspect" hint is removed.

### Decided: Templates (Dec 3, 2026)

The catalog is **Templates** in M3 and M4: the sidebar (Home, Templates,
Apps), Home's row, the page title and the search groups. In M4 the
person's own workflows show as **Workflows** under My work. Pablo and
Alexis approved it in #epd-desktop. The prototype and the design system
read the name from `catalogName` (`shell/sidebarSections.ts`).

### Decided: page titles and empty states (Dec 3, 2026)

Page titles match the sidebar. With the My work sidebar the pages are
**Assets**, **Builds** and, in M4, **Workflows**, and so are the back
links, search groups, link tips and Inspect parts. Only the Library
sidebar (an Inspect alternative) keeps "My assets", "My builds" and "My
workflows". The names come from `ownAssetsName`, `ownBuildsName` and
`ownWorkflowsName` (`shell/sidebarSections.ts`).

Every empty state is production's simple one (`EmptyState`): an icon on
a small round badge, a title, one line, and the action when there is
one. The fan of three pictures is gone. Mar approved both.

### Type scale (prototype decided, production pending, Dec 3, 2026)

Pablo's audit: Desktop has about 500 hard-coded sizes (`text-[13px]` 208
times, `text-[12px]` 151, and 11, 14, 15, 12.5px) and only 48 uses of its
own tokens (`text-ui` 13/20, `text-heading` 16/24, `text-subtitle` 18/28,
`text-title` 22/28, `text-display` 34/40). The shared design system uses
Tailwind's scale (`text-xs` 12/16, `text-sm` 14/20…), so Desktop mixes 12,
13 and 14; and `cn` (tailwind-merge) only knows `text-xxs` and
`text-xxxs` as sizes, so it reads `text-ui` as a colour and drops the
component's colour (`cn('text-base-foreground', 'text-ui')` gives
`'text-ui'`).

Decided by Mar for the prototype: the shared scale, no 13px. `text-sm`
14px is primary, `text-xs` 12px secondary, Tailwind's steps for headings
(`text-base`, `text-lg` modal titles, `text-2xl` page titles, `text-4xl`,
`text-6xl` Home's greeting). Never hard-code `text-[Npx]`. The prototype
moved to it in 64760c906; the design system pages use it too. Desktop's
own tokens (`text-ui` and the rest) are legacy: still defined in
`ui/tokens.css` for the gallery and the title bar app. Desktop production
is pending DrJKL's confirmation in the thread:
https://comfy-organization.slack.com/archives/C09A24D4692/p1796261120949479

### Open

| Question                                                             | Where it stands                                         |
| -------------------------------------------------------------------- | ------------------------------------------------------- |
| Recently used on Home, Recents in Create, the person's own Workflows | M4 only, still open.                                    |
| Home tab: production writes "Home", the prototype draws an icon      | Noted; the prototype is not changed.                    |
| Type scale in Desktop production: the design system's scale, no 13px | Prototype moved; production pending DrJKL (Type scale). |
| Key hints (`kbd`)                                                    | About ten local styles; not one design-system part yet. |

## Home layout tweak (2026-12-11)

Playground › Home layout, on Home in the versions with Home sections. It tries 10 ways to fit Templates, Apps, Recently used and Builds on a laptop window (1280×720 and up) without scrolling. Order and section switches still come from Home sections. Template and App tiles are square, titles stay on one line, and tile size follows the window.

- Link: `homeLayout=` one of `current` (default, left out), `compact`, `fold`, `tabs`, `rail`, `pairs`, `shelves`, `hero`, `list`, `welcome`, `grid`, `today`, `command`, `split`, `dock`, `accordion`, `filmstrip`, `feed`, `columns`, `nodes`, `icons`.
- Compact rows: greeting and search on one line, 2 square rows, recents as small cards, builds as slim rows. Fits the window: the tile size is worked out from the window so Builds ends at the bottom edge. Templates | Apps tabs: one big row with a switch. Your work on the right: Templates and Apps left, Recently used and Builds in a side column. Side by side: Templates and Apps in one band, recents and builds in the next. Titles on the left: each row has its title in a left column. Big Templates, slim rest: Templates large, Apps small, Builds as chips. Recently used as a list: a 3-column list. Keeps the welcome: centered greeting kept, smaller tiles. One grid: every row shares one column grid.
- Second round (modes 11 to 20): each one changes the kind of layout, not the row spacing. Priority is Templates, Apps, Recently used, Builds. Builds comes last but stays on screen at 1280×720 and up, with the sidebar open or closed.
  - `today`: one featured template on the left, a mosaic of Templates and Apps sized to the same height. Recents and Builds sit below. From App Store Today and Photos For You.
  - `command`: a centered launcher panel under the search, with square rows, a work row and a key hint footer. From Raycast, Linear's command menu and Arc.
  - `split`: an index on the left (Templates, Apps, Recently used, with a peek, and Builds pinned at the bottom). Hover or click previews the section in a big grid on the right. From the Figma file browser and Arc's peek.
  - `dock`: a full-height gallery of Templates and Apps that scrolls sideways, and a floating glass dock with recents and builds. From the macOS Dock and the trays in Canva and Runway.
  - `accordion`: one section open and filling the space. The others collapse to bars with thumbnails, and Builds is a short bar at the end. From Linear's groups and macOS Settings.
  - `filmstrip`: one big square preview with its title and an Open button, a filmstrip of Templates and Apps to scrub, and recents and builds beside the preview. From Lightroom's filmstrip and the Photos scrubber.
  - `feed`: one even square feed that mixes types with a tag on each tile, filter chips (All, Templates, Apps, Recently used), and Builds at the foot. From Midjourney Explore and Spotify's filter chips.
  - `columns`: full-height columns that scroll on their own: Templates, Apps, then Recently used with Builds pinned. From TweetDeck and Linear boards.
  - `nodes`: the sections are nodes on a dotted canvas, joined by wires: Templates and Apps lead to Recently used, which leads to Builds. From the ComfyUI graph and Lovart's canvas.
  - `icons`: big Template tiles, and Apps as rounded app icons with labels on a springboard panel. Recents and Builds sit below. From the iOS home screen and Launchpad.
- First run and the install card keep the current Home. On Cloud, Builds is left out.

## Card badges tweak (2026-12-21)

Playground › Card badges, on the Templates and Apps pages. Off (default), or the badges Desktop puts on a card's picture (crown, BETA, "Try HappyWan") at 24px, as shipped, or 20px. The badges are samples by place in the grid. Link: `cardBadge=` one of `24`, `20`; off is left out.

Mar closed platform#2195, which made Desktop's badges 20px. The size stays here as an option, not in production.
