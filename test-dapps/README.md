# Dapp conformance fixtures

One static dapp per area of the Freedom Browser Dapp Specification, served
from `serve.js` so that each folder is its own origin:

```bash
node test-dapps/serve.js 8768
```

With the **Development realm** toggle on in the Dapps pane, open
`http://<folder>.localhost:8768/` in Freedom; the dapp key is `dev:<folder>`.
Bare `http://localhost:8768/` lists the fixtures.

| Folder        | What it checks                                                                                                                                                                                                                                                    | Needs                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `core/`       | SPEC.md core: detection, `dapp_*` methods, error shape, consent, decline cache, events, update notice (bump the version in its manifest and reload)                                                                                                               | nothing                                                                 |
| `files/`      | every `files_*` method, scopes, conditional writes, type sniffing, quota and rate-limit errors, change events (copied from `FreedomBrowserDappSpec/examples/files`)                                                                                               | nothing                                                                 |
| `signed/`     | a signed manifest; re-sign with `_tools/sign-manifest.js` under another seed to raise the signing-key warning                                                                                                                                                     | nothing                                                                 |
| `swarm/`      | the four Swarm rows on the unified sheet, `swarm_requestAccess` without a second prompt, publish and the publish hook, feeds, messaging (copied from the spec's examples; write checks skip on a node without postage)                                        | a running Bee/Ant node with a usable postage batch for the write checks |
| `radicle/`    | the two Radicle rows, seed records, the unseed rule (copied from the spec's examples)                                                                                                                                                                             | the Radicle integration enabled; a public RID                           |
| `ipfs/`       | a dapp on a content-addressed origin: key form (`ipfs://<cid>`, `ipns://<key>`, bare name), the root reference from `X-Ipfs-Roots`, the reference-driven update notice on ipns and the manifest-hash fallback without a roots header; also the live fixture below | nothing in the harness; a pinned copy for the live run                  |
| `nomanifest/` | a site with no manifest: `window.dapp` exists, public tier only, `4100 no_manifest` on a request                                                                                                                                                                  | nothing                                                                 |
| `legacy/`     | a `freedom-manifest/1` site: not a dapp (SPEC.md §4.8)                                                                                                                                                                                                            | nothing                                                                 |

`test-e2e/dapps.spec.js` drives `core`, `files`, `signed`, `swarm` (unified
sheet and grant projection only), `nomanifest` and `legacy` through the
Playwright harness, and `test-e2e/dapps-ipfs.spec.js` drives `ipfs` under the
harness's `ipfs:` / `ipns:` stubs (raw CID, IPNS with and without the roots
header, an Ethereum name):

```bash
npx playwright test --project=harness test-e2e/dapps.spec.js test-e2e/dapps-ipfs.spec.js
```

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

1. Added with `files:private` and `swarm:publish`: the unified sheet carries
   the four Swarm rows, `swarm_requestAccess` resolves at once with no
   shipped prompt, `swarm_getCapabilities` says the node can publish, the
   per-call publish prompt in the Dapps pane names the site, type and size,
   a messaging call without its row is `4100 messaging_not_granted`, and the
   recorded reference is `bzz:<reference>`.
2. Added with no Swarm row: the key stays unconnected and
   `swarm_requestAccess` shows the shipped connect prompt, which waits for
   the user (reject gives 4001).

What the dev node cannot do: Bee's dev mode refuses direct (non-deferred)
uploads, which is how Freedom's publish, feed and GSOC paths upload, so the
fixture's publish check reaches the node and fails there; the spec asserts
that exact failure as the known limit, and `swarm_readData` is skipped.
Feeds and signing need the publisher identity in the vault, which the fresh
test profile has no vault for, so those rows are left unticked. The publish
hook, feeds and messaging checks therefore still need a Freedom with postage
and a vault: open the fixture there (from `serve.js` under the development
realm, or published), add it with every row, and run; the page's manual
checklist covers the prompts.

Live result, 2026-11-12: both cases pass (Bee 2.7.0 dev mode, Freedom v0.8.8
fork). The run exposed one gap, now fixed: a connected dapp calling a
messaging or feed method without that row got the shipped grant prompt
instead of `4100 *_not_granted` (providers/swarm.md §7).

### Radicle

`test-e2e/live/dapps-radicle.spec.js` serves `radicle/` under the development
realm (`http://radicle.localhost:<port>/`, dapp `dev:radicle`) against the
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
reject `4100 no_manifest`; `dapp_getProviders` lists files, radicle and swarm;
no battery indicator in the chrome.

`_tools/sign-manifest.js <manifest.json> <seed-hex|->` signs a manifest
(SPEC.md §4.6) with the host's own canonicaliser and verifier.
