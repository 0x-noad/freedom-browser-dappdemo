# Dapp conformance fixtures

One static dapp per area of the Freedom Browser Dapp Specification, served
from `serve.js` so that each folder is its own origin:

```bash
node test-dapps/serve.js 8768
```

With the **Development realm** toggle on in the Dapps pane, open
`http://<folder>.localhost:8768/` in Freedom; the dapp key is `dev:<folder>:8768`.
Bare `http://localhost:8768/` lists the fixtures, each link opening in a new
tab. `core`, `files` and `swarm` have a **Seed sample files** button that
writes files of several types and sizes (`files` in both marks, the others
private) through `_common/seed.js`, served to every fixture as
`/_common/seed.js`, so the explorer and the details pages have something to
show. `core`'s is in its page; the `files` and `swarm` pages are the
specification's byte for byte, so `serve.js` adds theirs as it serves them
(`_common/seed-button.js`, after the page's own scripts).

| Folder        | What it checks                                                                                                                                                                                                                                                    | Needs                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `core/`       | SPEC.md core: detection, `dapp_*` methods, error shape, consent, decline cache, events, update notice (bump the version in its manifest and reload)                                                                                                               | nothing                                                                 |
| `safe/`       | every `safe_*` method: JSON and byte values, conditional writes, key rules, the three quota errors, listing and paging (from `FreedomBrowserDappSpec/examples/safe`; see below) | nothing                                                                 |
| `files/`      | every `files_*` method, the shared and private marks, type-named queries, conditional writes, type sniffing, quota and rate-limit errors, change events (from `FreedomBrowserDappSpec/examples/files`; see below)                                                                                               | nothing                                                                 |
| `signed/`     | a signed manifest; re-sign with `_tools/sign-manifest.js` under another seed to raise the signing-key warning                                                                                                                                                     | nothing                                                                 |
| `swarm/`      | the four Swarm rows on the unified sheet, `swarm_requestAccess` without a second prompt, publishData with the publication record, publishChunk with readData and readChunk, publishFiles with getUploadStatus, feeds (create, write, update, read), the signing identity and a single-owner chunk written and read back, GSOC messaging (write checks skip on a node without postage)                                        | a running Bee/Ant node with a usable postage batch for the write checks |
| `radicle/`    | the two Radicle rows, node status, seed records, the unseed rule, and three signed writes behind their prompts: an issue, a comment on it and its state change                                                                                                                                                                             | the Radicle integration enabled; a RID (`_tools/radicle-home.js` bakes one) |
| `ipfs/`       | a dapp on a content-addressed origin: key form (`ipfs://<cid>`, `ipns://<key>`, bare name), the root reference from `X-Ipfs-Roots`, the reference-driven update notice on ipns and the manifest-hash fallback without a roots header; also the live fixture below | nothing in the harness; a pinned copy for the live run                  |
| `nomanifest/` | a site with no manifest: `window.dapp` exists, public tier only, `4100 no_manifest` on a request                                                                                                                                                                  | nothing                                                                 |
| `legacy/`     | a `freedom-manifest/1` site: not a dapp (SPEC.md §4.8)                                                                                                                                                                                                            | nothing                                                                 |

**What comes from the specification.** `files/`, `radicle/`, `safe/` and
`swarm/` began as copies of the specification's `examples/` at its commit
`0a24a23`; every file of them is now the specification's, byte for byte, at
the commit `dappspec.ref` pins (`6f0a4c1`, `draft-2026-12-10.2`), and so are
`harness.js`, `style.css` and `icon.png` of `core/` and `ipfs/`.
`_tools/examples-copied.json` lists all of it (a file under `extended` would
be this repository's own; none is). `_tools/dappspec.test.js` checks it,
reading the specification at the pin with `git show`, never from its working
tree, and runs the manifest validator on the specification's
`schemas/manifest-cases.json`. When the pin moves and a copy no longer
matches, take the specification's file.

`test-e2e/dapps.spec.js` drives `core`, `files`, `signed`, `swarm` (unified
sheet and grant projection only), `nomanifest` and `legacy` through the
Playwright harness; `test-e2e/dapps-ipfs.spec.js` drives `ipfs` under the
harness's `ipfs:` / `ipns:` stubs (raw CID, IPNS with and without the roots
header, an Ethereum name); `dapps-ui.spec.js` makes the core and files pages'
manual checks assertions (indicator states, the connect prompt before Add and
`4100 not_in_manifest` after, the developer setting going off, the sheet's
header, the launcher tile, the details page's sections, usage and rows, the
folders, icons, filters, sort and row menus (Copy to Shared and Delete
included) in `freedom://files`, what the Swarm and the Radicle node hold
listed there in their folders (both nodes stood in for by `standInNodes`),
the Remove dApp sheet);
`dapps-files-slow.spec.js` runs the files page's slow checks;
`dapps-safe.spec.js` runs the safe page's checks and limits, the details
page's Safe section with a real export, and the Agent-custody prompts for
safe and files; `dapps-identity.spec.js` runs
against a real identity vault (the `seedVault` fixture option, or
`FREEDOM_TEST_IDENTITY=real` for none): the create-identity step, the unlock
prompt at Add and on a locked safe call, the cached dismissal,
`identityChanged`, the locked Safe section and the sealed explorer. Every other dapps spec
runs on the harness's stand-in identity (unlocked, deterministic keys), so
the fixtures need no password. The Swarm and Radicle pages' manual checks live in the live specs
(`test-e2e/live/dapps-swarm.spec.js`, `dapps-radicle.spec.js`), the wallet
connection in `test-e2e/live/dapps-wallet.spec.js`.

```bash
npx playwright test --project=harness test-e2e/dapps*.spec.js
```

**Everything, unattended:** `npm run test:dapps` runs lint, the unit suites,
the harness specs and the local live runs (Swarm on `bee dev` behind the
shim, Radicle on the isolated node, IPFS on a throwaway Kubo, the wallet
connection) in order, skips a stage whose prerequisite is missing and says
why, and writes `test-results/dapps-suite.md`. `--only`, `--skip` and
`--network` (adds the mainnet web3 case) select stages. Not automated: the
Freedom Agent's prompts on a tab it holds, and GSOC delivery on the real
network (deterministic on the dev node, observed in two funded runs of six).

## Testing by hand: the guide

```bash
npm run guide:dapps
```

serves the test dapps, starts local Swarm, IPFS and Radicle networks, opens
Freedom on a profile of its own and lands on the **Test guide** dapp
(`guide/`): the steps, in order, that reach every screen, prompt and flow of
the specification, each with links that open in a new tab, what to do, what
to see, a mark and a note. Progress is kept, so the same command goes on where
you stopped; `npm run guide:dapps -- --fresh` starts over with an empty
profile and keeps the old notes beside the new ones. Quit Freedom or press
Ctrl-C to end. A first Swarm run downloads Bee (`_tools/fetch-bee.js`).

- The notes are written to `test-dapps/_live/guide/report.md`, problems first
  (gitignored, like the profile and the logs beside it).
- Nothing reaches a public network: Swarm is `bee dev` behind the shim with
  free postage, IPFS a Kubo without peers, Radicle an isolated home. A network
  whose ports are taken or whose tool is missing is left out, and its steps
  say why; `--no-swarm`, `--no-ipfs` and `--no-radicle` leave one out on
  purpose. Your own profiles are never opened.
- Dashed buttons are the launcher's: lock the identity, restart Freedom
  (sealed), set a small allowance, serve another manifest (`_tools/guide/variants.js`),
  republish the IPNS name, connect the scripted Agent (`_tools/guide/model.js`:
  a local model server that answers "hold prompts", "list files", "read a
  file", "add a file" with the tool call each names), set the identity aside.
  They reach the app through Node's inspector on a local port; the app carries
  nothing for them.
- `guide/steps.js` is the test as data. `UI_INVENTORY` in it lists every screen
  and state; `_tools/guide/guide.test.js` fails when one has no step, when a
  fixture is linked from none, or when the chrome gains a prompt kind.

- **Surfaces** (`surfaces/`, `http://surfaces.localhost:8768/`, linked from
  the top of the guide; `npm run guide:dapps -- --surfaces` opens Freedom on
  it instead of the guide) is the same ground as one dApp of one page, for
  looking: open the sidebar on its dApps tab and go down the buttons. Every
  button acts on this dApp itself and what it raises shows in the pane of the
  same tab; the page never goes to another address, and only the five links
  to Freedom's own pages open a tab. Its sections are Freedom's pages, Sheets
  (Add dApp, Permissions update, the unsigned, signed, needs-a-newer-Freedom
  and unknown-provider edges, Remove dApp), Notices (the updates, Error
  reading, Signing key changed), Prompts (storage, unlock, the Agent's, one
  per Swarm and Radicle call), Banner states (the thirteen) and Reset. A
  button first has the launcher put the dApp where it starts from (added
  with everything by what the sheet's Add runs, or not added; its own
  manifest; no hold, no budget spent), so they can be pressed in any order.
  A notice swaps the dApp's own manifest on the server (`surfaces` in
  `_tools/guide/variants.js`) and reloads the page in place; Locked and
  Identity needed restart Freedom, which comes back on this page. The line
  at the bottom says what the dApp was told, with the code of a refusal;
  after a refusal the page reloads itself, since Freedom remembers a Decline
  for the document (untick the box to see that). Provider unavailable is a
  stand-in: the launcher tells the running app that Radicle is disabled for
  the profile, which no setting does without taking the sidebar away.
  `surfaces/buttons.js` is the page as data, and
  `_tools/guide/surfaces.test.js` fails when a pane case of `UI_INVENTORY`
  (indicator, banner, pane, prompt, notice) has neither a button nor a line
  in its `NO_BUTTON`, when one of the banner's thirteen states has no button,
  or when a button names an action, a manifest or a call that does not exist.
  The control endpoint answers this dApp on its own origin, for itself only.
  (`guide/surfaces.html`, the earlier list of links into other fixtures, is
  superseded and points here.)

Fixtures that exist for the guide: `prompts/` (one button per prompt, delayed
ones for background tabs, no icon, the longest texts, a provider Freedom
lacks; also published to the local Swarm), `reader/` (a second dapp holding
`files:read`), `changing/` and `signed/` (manifests the guide switches),
`wallet/` (the wallet beside the specification). `_common/lab.js` is the
button harness they share. A button with an id can be pressed from the
address: `http://prompts.localhost:8768/#run=req-all` presses **Request
everything** once the page has loaded, `#run=<id>,<id>` several in order,
each after the one before it has its answer, and `#mark=<id>` only outlines
one, for the storage prompt, which follows a press of the person's own.

Not reachable by hand in this revision: the wider-scope row (no capability
carries a scope), the "experimental" tag (no provider is), a damaged store,
an Ethereum name as a key (needs a real name; the harness covers it).

## Live run on IPFS, fully local

```bash
node test-dapps/_tools/live-ipfs-local.js
```

needs only the `ipfs` CLI (Kubo) and the native addon. It starts a throwaway
Kubo (`ipfs init --profile=test`: no bootstrap peers, no mDNS, private
ports), adds `ipfs/` and a copy with the manifest version bumped, publishes an
IPNS name offline, and serves a small delegated-routing index
(`routing/v1`) whose answer for every block is the Kubo gateway over plain
HTTP and whose IPNS records are proxied from Kubo. Freedom's native node is
pointed at that index alone (`FREEDOM_IPFS_DELEGATED_ROUTERS`, read by
`src/main/ipfs/freedom-ipfs-native-node.js`), so it fetches blocks and
resolves the name exactly as it does on the network, from this machine
only. The spec's update case republishes the name offline mid-test
(`FREEDOM_LIVE_DAPP_IPNS_OFFLINE`). About 30 s for all three cases.

Kubo's own routing API (`Gateway.ExposeRoutingAPI`) is not enough on its
own: it lists the node as a provider only for the roots it recorded on add,
and it cannot provide the other blocks without peers, so the native node
found the directory but not the files in it. The index sidesteps that.

Live result, 2026-11-12 (Kubo 0.39, freedom-ipfs 0.4.6): raw CID, ipns name
(reference `ipfs:<base cid>` from the native ETag) and the update notice all
pass, in 31 s.

## Live run on the real IPFS node

The run below is the network check: the same spec against the pinned builds
and the public delegated routers. The local run above is the one to reach
for day to day.


The harness never touches the network, so the native node's own resolution
(delegated routing, IPNS records, the gateway's `X-Ipfs-Roots` header) is
checked by hand with a pinned copy of `ipfs/`. With Kubo installed:

```bash
ipfs add -rQ --cid-version=1 test-dapps/ipfs
```

prints the folder's CID (currently
`bafybeihw76npioufgxqelcbdub6dmucs6jqj6dp2izy4ufsfpmnademqia`; it changes with
any edit). Freedom's node fetches from HTTP-capable providers found through
delegated routing, so a copy on a pinning service that is IPNI-indexed
(Pinata, Storacha, Filebase) is the reliable source; `ipfs dag export <cid>

> ipfs-check.car`makes the CAR to upload. Then, with a running`ipfs daemon`:

```bash
ipfs key gen ipfs-check
ipfs name publish --key=ipfs-check /ipfs/<cid>
```

prints `k51…`, the IPNS key. In Freedom (production, not the harness):

1. `ipfs://<cid>/`: press **Request**, add, **Run**. Every check passes; the
   details page shows key `ipfs://<cid>` and root reference `ipfs:<cid>`.
2. `ipns://<k51>/`: the same, with key `ipns://<k51>` and the root reference
   `ipfs:<cid>` when the node sent `X-Ipfs-Roots`, else "reference
   unavailable" (SPEC.md §5.1).
3. Bump `version` in `ipfs/freedom-manifest.json`, add again, republish the
   name at the new CID, reload `ipns://<k51>/`: the update notice appears and
   capability calls reject `4100 update_pending` until **OK**.
4. A name whose contenthash points at the CID (`ipfs://<name>.eth/`) keys as
   the bare name with the reference `ipfs:<cid>`.

**Pinned for the suite** (upload the folder itself as the root; the CID
depends only on the contents):

| Build                                 | CID                                                           |
| ------------------------------------- | ------------------------------------------------------------- |
| `ipfs/` as checked in (version 1.0.0) | `bafybeihw76npioufgxqelcbdub6dmucs6jqj6dp2izy4ufsfpmnademqia` |
| the same with `version` at 1.0.1      | `bafybeieatltgbsarmi6kdgbclkv6xlhpkfhyfvchi7ngd6qpqwkne7samu` |

Any edit to `ipfs/` changes the first CID and the suite's default; pin the
new folder and update the defaults in `test-e2e/live/dapps-ipfs.spec.js` and
`_tools/live-ipfs.js`. The IPNS name
`k51qzi5uqu5dlgsh7j1d3xsjtht8mbn5drrl3man1k6eypsmcxvhuzz6qyk79c` is the
`ipfs-check` key of a local Kubo; its record lasts 48 h and is republished
while that daemon runs, so `ipfs name publish --key=ipfs-check /ipfs/<base cid>`
refreshes it.

`test-e2e/live/dapps-ipfs.spec.js` drives steps 1 to 3 on the real node
(`FREEDOM_LIVE_DAPP_CID`, `FREEDOM_LIVE_DAPP_IPNS`, and for step 3
`FREEDOM_LIVE_DAPP_UPDATE_CID` plus `FREEDOM_LIVE_DAPP_IPNS_KEYNAME`, the local
Kubo key name that republishes the name mid-test):

```bash
FREEDOM_LIVE_DAPP_IPNS_KEYNAME=ipfs-check npx playwright test --project=live test-e2e/live/dapps-ipfs.spec.js
```

or, with the daemon up, `node test-dapps/_tools/live-ipfs.js --pinned`, which
republishes the name first and waits until Freedom's node can fetch both
builds.

The whole run is scripted once a Pinata API key is on disk at
`~/.config/freedom-dapps/pinata.jwt` (or in `PINATA_JWT`): `_tools/pin-pinata.js
<folder>` pins a folder and prints its CID, and

```bash
node test-dapps/_tools/live-ipfs.js
```

pins the base build and a 1.0.1 copy, publishes the name from the local
daemon, waits until Freedom's node can fetch both, and runs the live spec
including the update case. `--skip-update` leaves the bumped build out.

Content only a local Kubo holds is not enough: Freedom's node fetches from
HTTP-capable providers found through delegated routing, so every build under
test (the bumped one too) has to be pinned on an indexed service. A local
`ipfs name publish` is enough for the name itself.

Live results, 2026-11-11 (Freedom v0.8.8 fork, freedom-ipfs 0.4.6, fixture
pinned on Pinata, name published from a local Kubo 0.39):

- `ipfs://bafybeihw76…/`: dapp detected, added, the battery passes, reference
  `ipfs:bafybeihw76…`.
- `ipns://k51qzi5uqu5dlgsh7…/`: the same, reference `ipfs:bafybeihw76…`. The
  native gateway sends no `X-Ipfs-Roots`; the root comes from its ETag
  (`fi1:<root>:<path>:<size>`), which the fetcher reads when the header is
  absent.
- Update: republishing the name at the 1.0.1 build and reloading raised the
  notice (calls rejected `4100 update_pending`, `pendingVersion` 1.0.1); OK
  applied it, the reference moved to `ipfs:bafybeieatltg…`. The new record
  was visible to Freedom's node on the first reload after the publish. A
  freshly pinned build took about nine minutes to become fetchable through
  delegated routing.

## Live runs on Swarm, Radicle and web3

### Swarm (`bzz://`)

Nothing is published anywhere: `_tools/live-swarm.js` runs the whole thing
against a local Bee in dev mode (an in-memory node with no network and a free
postage batch; `_tools/fetch-bee.js` installs the pinned release, Bee 2.7.0,
the last with `bee dev`, into the gitignored `bee-bin/`):

```bash
node test-dapps/_tools/live-swarm.js
```

It starts `bee dev` on `127.0.0.1:1633`, buys a batch, uploads `swarm/` as a
collection with `index.html` as the index document (the reference is
content-addressed, so it is the one a mainnet publish would give and changes
with any edit), and runs `test-e2e/live/dapps-swarm.spec.js` with it. Freedom
adopts the node on 1633 (the live fixtures seed that decision) and serves
`bzz://<reference>/` from it. A node already on 1633 is used as it is;
`--keep` leaves the dev node running. About 10 s end to end.

Two cases:

1. Added with `files:own` and `swarm:publish`: the unified sheet carries
   the four Swarm rows, `swarm_requestAccess` resolves at once with no
   shipped prompt, `swarm_getCapabilities` says the node can publish, the
   per-call publish prompt in the Dapps pane names the site, type and size,
   a messaging call without its row is `4100 messaging_not_granted`, and the
   recorded reference is `bzz:<reference>`.
2. Added with no Swarm row: the key stays unconnected and
   `swarm_requestAccess` shows the shipped connect prompt, which waits for
   the user (reject gives 4001).

How the dev node carries the whole write battery. Bee's dev mode refuses
direct (non-deferred) uploads, so `live-swarm.js` sets
`FREEDOM_SWARM_DEFERRED_UPLOADS=1` for the run (`src/main/swarm/upload-mode.js`,
read in the source tree only) and the publish, chunk and single-owner-chunk
uploads go deferred. Dev mode also has no store at all behind `POST /chunks`
and `POST /soc` ("operation (is) not supported in dev mode", Bee 2.7.0), so
`live-swarm.js` runs the dev node on 1643 and puts `_tools/bee-dev-shim.js`
on 1633 in front of it: the shim stores content-addressed and single-owner
chunks (validated with bee-js's own unmarshallers), serves them back through
`/chunks` and `/bytes`, answers `GET /feeds` sequence lookups with Bee's
index headers, delivers every stored single-owner chunk to the
`/gsoc/subscribe` sockets at its address, and forwards everything else. Every
row is ticked, the run starts with a seeded, locked vault, each per-call
prompt (the vault unlock inside the feed prompt included) is approved, and
every check is asserted to pass: publish hook and read-back, `publishChunk` →
`readData`, feed create, write and read, the signing identity, and a GSOC
send delivered back to the dapp's subscription. `node
test-dapps/_tools/bee-dev-shim.js` also runs the shim on its own
(`--listen`, `--upstream`).

Live result, 2026-11-18, dev node behind the shim with deferred uploads: every
check passes, GSOC delivery included, in 18 s; the P33 case (`requestAccess`
from an added dapp opens the unified sheet) passes.
Earlier, 2026-11-12: both cases pass (Bee 2.7.0 dev mode, Freedom v0.8.8
fork). The run exposed one gap, now fixed: a connected dapp calling a
messaging or feed method without that row got the shipped grant prompt
instead of `4100 *_not_granted` (providers/swarm.md §7).

#### The full write battery, on a funded node

The publish hook, feeds, signing and messaging checks need a real node with
a usable postage batch. `--node` runs them against the node another Freedom
owns (its managed Ant on its profile's API port), with the postage that
Freedom bought, without touching that Freedom's profile:

```bash
node test-dapps/_tools/live-swarm.js --node http://127.0.0.1:<port> [--ref <hex>]
```

A plain TCP proxy on `127.0.0.1:1633` forwards to that API, so the Freedom
under test adopts "the node on 1633" like any other. `--ref` names the
fixture as already published from that Freedom; without it the current
`swarm/` is uploaded through the proxy with the node's usable batch (never
bought here). The spec then runs with `FREEDOM_LIVE_SWARM_FUNDED=1`: every
row ticked, a seeded vault (one derived account, locked) for the publisher
key, and each per-call prompt approved as it comes: the two publish prompts
(`publishData`, `publishChunk`), the feed prompts with the vault unlock
inside the first one, the signing-identity prompt and one prompt per GSOC
send. The port is the `apiPort` of that profile's `bee` record in its
`profile-registry.json` under the `Freedom Dev` (or `Freedom`) data folder.

Live result, 2026-11-12, against a Freedom v0.8.8 vault fork's node
(antd 0.5.77, depth-20 batch) over six runs:

- Every write check passes: the publish hook marks the stored file published
  and verified with the publish's reference; the published reference serves
  its bytes as `bzz://<reference>/`; a `publishChunk` reads back through
  `swarm_readData`; create feed, write and read one entry; the app-scoped
  signing identity; `swarm_subscribe` and `swarm_sendGsoc` accepted by the
  node with a prompt per send. The details page lists the feed, the
  publisher identity and the publish history afterwards.
- GSOC delivery back to the node's own subscription (the fixture waits up to
  120 s over three sends) was observed in two runs of six: the message is
  pushed into the network and has to reach a light node's neighbourhood
  again, which is the network's to make. The spec tolerates that one
  outcome and says so in the output.
- Two fixture bugs came out of it: `swarm_readData` of a `publishData`
  reference returns the single-file manifest that reference is, not the
  bytes (the raw-bytes read is `publishChunk` → `readData`); and the vault
  unlock showed on every feed prompt because the identity status call
  failed on a Radicle data path too long for its control socket in a
  non-catalog profile (the live fixtures now put that home under `/tmp`;
  a `--profile-dir` launch of Freedom hits the same upstream fault and
  shows "Set Up Your Identity" over a vault that is there).

### Radicle

**By hand.** The radicle fixture needs a running node with a repository to
seed. `node test-dapps/_tools/radicle-home.js` bakes an isolated Radicle
home (fresh identity, no seeds, no peers) at `/tmp/freedom-rad-dapps` and
imports `_tools/radicle-fixture/` into it as a two-commit repository with one
issue; it prints the RID and writes `radicle/fixture-rid.json` (gitignored),
which the fixture page reads to prefill its RID field. Launch Freedom on that
home with `FREEDOM_RADICLE_DATA=/tmp/freedom-rad-dapps npm start` and
**Start Radicle at launch** on; the node stays off the public network, so
seeding and the issue written by the fixture never leave this machine.
`--reset` rebuilds the home.

The fixture helper runs `git init -b main`, which needs git 2.28 or newer
first on `PATH` (an old Homebrew git in `/usr/local/bin` fails with
`unknown switch 'b'`; `PATH=/usr/bin:$PATH` picks Apple's).

`test-e2e/live/dapps-radicle.spec.js` serves `radicle/` under the development
realm (`http://radicle.localhost:<port>/`, dapp `dev:radicle:<port>`) against the
isolated, pre-baked Radicle node `test-e2e/radicle-fixtures.js` builds (fresh
identity, no peers, a two-commit fixture repo), so seeding and unseeding never
reach the public network. It needs the libradicle addon (`npm run
radicle:download`); the canopy build those fixtures also look for is not used.

```bash
npx playwright test --project=live test-e2e/live/dapps-radicle.spec.js
```

The fixtures run `git init -b main`, which needs git 2.28 or newer; a stale
`/usr/local/bin/git` (2.23) shadowing Apple's git made the first run here
fail until Apple's came first (`PATH=/usr/bin:$PATH`).

Live result, 2026-11-12: every check passes. The unified sheet carried the
two Radicle rows, `radicle_requestAccess` resolved in 2 ms without the shipped
prompt, the seed prompt named the RID, and the unseed prompt read "you seeded
this yourself", since the fixture repo was imported by the identity before the
dapp asked to seed it. That last point exposed a bug the run fixed: a dapp's
`radicle_seed` of a repo already seeded used to claim the repo for the dapp
(providers/radicle.md §10.3 forbids it), so the unseed prompted as
dapp-seeded.

The spec then presses the fixture's write button: with `radicle:signing` held
per call (always-allow off) the write prompts on the shipped screen with its
title and description ("Open this issue as you?"), `radicle_createIssue`
returns the issue id, and the issue reads back through the `rad:` scheme
(`fetch("rad:<rid>/issues")` from the dapp page). The isolated node keeps the
issue on this machine. This exposed a second gap, also fixed: a dapp's signed
writes used to go through on the tier grant alone, without the per-write
prompt providers/radicle.md §3 asks for when always-allow is off.

### web3 (`web3://`)

`test-e2e/live/dapps-web3.spec.js` opens the ERC-8244 example app
`docs/protocols/onchain-apps.md` names, read from Ethereum mainnet through the
chain-data router, and checks the dapp surface of a site with no manifest on a
dapp scheme (`FREEDOM_LIVE_WEB3_APP` picks another contract):

```bash
npx playwright test --project=live test-e2e/live/dapps-web3.spec.js
```

Live result, 2026-11-11 (4 s): `window.dapp` is an object with `dapp_fetch`
(web3 only, SPEC.md §7.14); `dapp_getManifest` and `dapp_requestCapabilities`
reject `4100 no_manifest`; `dapp_getProviders` lists the four providers;
no battery indicator in the chrome.

`_tools/sign-manifest.js <manifest.json> <seed-hex|->` signs a manifest
(SPEC.md §4.6) with the host's own canonicaliser and verifier.
