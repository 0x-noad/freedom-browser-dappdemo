# Dapps (`window.dapp`)

Freedom implements the [Freedom Browser Dapp Specification](../../FreedomBrowserDappSpec/SPEC.md)
(specVersion `1`): a static site on `bzz:`, `ipfs:`, `ipns:` or `web3:`
that serves a `freedom-manifest/2` is a **dapp**, gets `window.dapp`, and is
granted access on one consent sheet in the Dapps sidebar pane.

## Where things live

| Part                                                                                       | Files                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dapp key, manifest fetch and validation, root reference, update notices, consent, dispatch | `src/main/dapps/core.js`, `dapp-key.js`, `manifest-fetcher.js`, `manifest-validator.js`, `manifest-signature.js`, `icon.js`                                                  |
| Stores (`dapps.json`, `dapp-grants.json`, `dapp-log/`: the log store, one encrypted file per session) | `src/main/dapps/dapps-store.js`, `grants-store.js`, `activity-log.js`, `json-store.js`                                                                             |
| Identity-keyed stores and their keys                                                       | `src/main/dapps/identity-keys.js`, `identity-store.js`                                                                                                                       |
| Safe provider (`dapp-safe/`: one encrypted key-value store per dapp)                        | `src/main/dapps/safe-service.js`                                                                                                                                             |
| Files provider (`dapp-files/`: one encrypted pool, files marked shared or private)          | `src/main/dapps/files-service.js`, `files-worker.js`, `cid.js`, `mime-sniff.js`, `file-names.js`                                                                             |
| Decrypted exports with an `index.json`                                                      | `src/main/dapps/dapp-export.js`                                                                                                                                              |
| Plaintext copies a file's row asks for (staged for `freedom://publish`, on the clipboard)      | `src/main/dapps/plain-copies.js`, `file-clipboard.js`; the staged publish in `src/main/swarm/publish-service.js`                                                             |
| What the user's Swarm and Radicle nodes hold now, for `freedom://files`                        | `src/main/dapps/node-entries.js`; the page's model in `src/renderer/pages/scripts/files-view.js`                                                                             |
| Prompts drawn by the chrome, one per window                                                | `src/main/dapps/prompt-broker.js`, `src/renderer/lib/dapps-ui.js`; the sheet's parts in `dapps-sheet.js`; what a per-call prompt says of a call in `dapps-percall.js`         |
| The release a manifest's `minSpecVersion` needs                                            | `src/main/dapps/host-releases.js`                                                                                                                                            |
| The state of a tab and of a dapp away from its tab (six colours, thirteen states)          | `src/main/dapps/dapp-state.js` (pure; `core.js` gathers the facts)                                                                                                           |
| Dismissed standing notes (`dapp-ui.json`)                                                  | `src/main/dapps/ui-store.js`, `src/renderer/lib/dapps-notes.js`                                                                                                              |
| Shipped-provider integration (Swarm, Radicle, wallet)                                      | `src/main/dapps/shipped-providers.js`; hooks in `src/main/swarm/swarm-provider-ipc.js`, `src/main/swarm/permission-manifests.js`, `src/main/radicle/radicle-provider-ipc.js` |
| Page shim (`window.dapp`) and the internal pages' API                                      | `src/main/webview-preload.js` (`DAPP_INJECT_SOURCE`, `freedomAPI.dapps*` / `files*`)                                                                                         |
| Chrome bridge                                                                              | `src/main/preload.js` (`window.dapps`)                                                                                                                                       |
| Freedom Agent's shared-pool tools (`dapp_files_list` / `read` / `add`)                     | `src/main/dapps/agent-files.js`, `src/main/agent/pi-dapp-files-tools.js`; wired in `src/main/agent/freedom-agent-service.js`                                                 |
| The added keys the Swarm and Radicle chrome paths consult; Swarm permission screen hand-off | `src/renderer/lib/dapps-tab.js`; callers in `swarm-provider.js`, `radicle-provider.js`, `wallet/permission-manage.js`                                                       |
| Surfaces                                                                                   | Dapps pane and sheet in `src/renderer/index.html` + `styles/dapps.css`; `src/renderer/pages/dapps.html` (launcher, details, session log), `files.html` (explorer); their shared parts in `pages/scripts/dapps-page-kit.js`, their styles in `pages/styles/dapps-pages.css` |
| Capability registry                                                                        | `src/main/dapps/registry.json` (a copy of the specification's)                                                                                                               |

## Wire

- Page → main: `window.dapp.request({ method, params })` posts to the
  webview preload, which invokes `dapp:request`. Main derives the dapp key
  from the sender frame, never from the page.
- Main → page: `dapp:event` (`capabilitiesChanged`, `updatePending`,
  `updateApplied`, `providersChanged`, `identityChanged`, `files:changed`,
  `safe:changed`).
- Main → chrome: `dapps:prompt` with a token; chrome answers with
  `dapps:prompt-answer`. One sheet per window; a sheet dies with its tab.
  Kinds: `consent`, `storage`, `unlock`, `create-identity`, `custody-write`,
  `custody-safe-read`, `per-call`, `remove`.
- Chrome and the internal pages read and change grants over `dapps:*`
  (allow-listed per page in `src/main/ipc-sender-policy.js`).

## Development realm

The Dapps pane's **Development realm** toggle (setting `dappsDeveloperRealm`,
off by default, in the collapsed **Developer settings** group) admits
`http://<label>.localhost[:port]` pages as dapps keyed `dev:<label>:<port>`
(`80` when the URL names none), with
their own safes and their own files pool. While it is on,
`getPermissionKey` itself emits `dev:<label>:<port>` for such an origin, in both
processes, so the shipped Swarm, Radicle, wallet and site-permission stores
agree on the key with no mapping layer (SPEC.md §3.6). The port is part of
the key because every loopback service answers for every `*.localhost`
host: the same label on another port is another dapp. **Wipe dev data**
removes all of it. Fixtures: `test-dapps/README.md`.

## Encryption at rest

Two keys derive from the identity vault's BIP-39 seed (HKDF-SHA256,
`src/main/dapps/identity-keys.js`, SPEC.md §8.1): `freedom-dapp-safe/1`,
dropped on every lock, and `freedom-dapp-files/1`, kept from the first unlock
until exit. No key file and no OS credential store. Each store keeps its data
under an id derived from its key (`identity-store.js`), one directory per
recovery phrase, so what another phrase encrypted shows as "from a previous
identity" and opens again if that phrase is imported back. Beside the
encrypted data, in clear: usage counters keyed by dapp key, and removals
waiting for the next unseal. Data of builds before 0a24a23 is not migrated.

## Audit (2026-11-12)

Three audits of the branch (conformance with the specification as written,
functional correctness, security) and what each found and changed are kept
in `docs/dapps-audit-2026-11-12.md`. Rules the audits settled:

- Every shipped tier of an added dapp is a row: a paused row refuses its
  own calls (`4100 disabled`), `swarm:publish` and `radicle:node` are
  enforced in main like the others, revoking `radicle:signing` drops the
  shipped signing grant, Radicle writes are rate-limited per key (60 per
  minute, core `-32005` with `retryAfterMs`, radicle.md §4.1), and a
  Swarm per-call row that reports no prompt is refused in main
  (`prompt_required`) as Radicle's already was.
- An added dapp on a name-hosted, `web3://` or `dev:` origin is re-checked
  on every load and at most every 30 s otherwise; the recorded build is
  recognised by its reference before anything is parsed or the icon is
  fetched (§4.7). Redirects are followed within the origin only.
- The main process's own fetches of a `web3://` document (the inline
  manifest, `dapp_fetch`) are announced to the onchain request guard
  (`src/main/dapps/main-fetches.js`), which would otherwise cancel them.
- The Files index keeps every map as a null-prototype object: `constructor`
  and `__proto__` are ordinary file names. The index is saved before a blob
  is unlinked, so a crash leaves an orphan blob and never a dangling entry.
  The activity log is encrypted too: a file's name appears nowhere on disk
  in clear. I/O errors reach the page with a fixed message.
- A write's size is judged before its bytes are copied, both in the page
  shim (512 MiB) and in main, and writes have a per-key byte budget like
  reads. `dapp_fetch` of a `web3:` target is limited to 30 per minute and a
  451 gate response is never handed to a page.
- `*.localhost` is the development realm's spelling, so a top-level load of
  the bundled node's API under such a host is refused (it would run gateway
  content as the user's dev dapp). The dev key carries the port
  (`dev:<label>:<port>`, SPEC.md §3.6), so no other
  loopback service can be a dev dapp's origin.
- A shipped `swarm_requestAccess` or `radicle_requestAccess` from an added
  dapp opens the unified sheet with that provider's manifest rows
  (`dapps:request-provider-rows`), never the shipped connect prompt, and is
  refused `4100 not_in_manifest` when the manifest declares none; the
  renderer draws no publish approval for an added dapp without the row.
- Public-tier answers to a site without a record describe the host build
  only (SPEC.md §6.2, §7.4, §7.5): `dapp_getProviders` carries `status` and
  `reason` for added dapps alone, `providersChanged` goes to added dapps
  alone, and `files_getQuota` returns the defaults (nothing used, no pool)
  until the dapp is added, with the pool figures only while a Files row is
  held (providers/files.md §8.2, N3).
- Hashing, encrypting and writing a file's bytes, and reading and decrypting
  them, run on a worker thread (`files-worker.js` through the shared
  `task-worker-host.js`); the Files service's byte-touching methods are
  async and its mutating calls run one at a time. Without a worker the same
  code runs on the main thread.

## Surfaces after the spec's 2026-11-18 commits (S1–S5)

- The pool cap is **Total dapp storage** in the Dapps pane summary (4 / 8 /
  16 / 32 GB, default 8 GB). `freedom://files` shows the cap and each
  allowance with links to where they are set and has no storage controls.
  An allowance is clamped to the cap on every read, so a cap raised later
  restores the stored figure. A write that breaks several limits reports the
  first of `file_too_large`, `dapp_quota`, `pool_quota` (files.md §7, P42).
- Author text (N12): `name`, `description`, every `why` and `author.name`
  render as plain text in italics with quotation marks and a "The dapp's
  own words" title, on the sheet, the pane banner, the tiles and the details
  page; the sheet header shows the description beneath name and version.
- `minSpecVersion` above the host's: a "Needs Freedom spec `<n>` or newer"
  tag on the sheet header, a "needs a newer Freedom" tile badge and a marked
  Info row; nothing is blocked. Tiles carry at most one badge: update
  pending, signing key changed, manifest invalid, manifest missing, paused,
  needs a newer Freedom.
- Freedom Agent reads and adds go to the Agent's own log (key `agent`),
  shown in `freedom://files` as **Agent log** with its own Clear; a dapp's
  activity log never carries Agent entries.

## After the spec's 2026-11-19 commits (P43–P62)

- `dapp_getManifest` carries `pending` (`update`, `missing`, `invalid` or
  `key-change`) while a §5 notice is unanswered, and `updatePending` is its
  `update` case alone; an added dapp gets its record back even while the new
  build's manifest is missing or invalid (§7.4, P48).
- A requested scope must be compatible with the manifest's (§6.4, P56):
  equal or narrower, an exact type under a manifest wildcard, authors a
  subset; a filter the request omits means the manifest's. The grant carries
  the requested scope (the sheet answers with ids and ticks only).
- Key rotation (§4.6, §5.7, P57): a manifest whose `rotation.from` is the
  recorded key and verifies is an ordinary update whose notice says the key
  rotated; OK records the new key and every grant survives. One hop: a
  rotation endorsed by any other key is the key-change warning as before.
  `manifest-signature.js` signs with `rotateFrom` and verifies `rotation`;
  the fetcher reports a verified rotation as `rotation: { from }` and ignores
  one that does not verify.
- `$schema` (a string) is accepted in the served manifest and ignored;
  inline on `web3://` it is a manifest error (§4.2, P60).
- The storage prompt (providers/files.md §8.8, P58): a write, `writeJson` or
  copy over the allowance, when the allowance is below the
  cap and the write fits the pool, asks in the Dapps pane ("<name> needs
  more storage") with the presets above the allowance that fit the write
  (the cap itself when it is not a preset); one tap sets the allowance and
  the write proceeds. Not now, the 300 s timeout or closing the sidebar
  reject `4300 dapp_quota` and cache the decline for the document. No prompt
  without a user gesture in the last 60 s (the guest's input stream,
  `external-protocol.js` `lastUserGestureAt`), under Agent custody, or when
  nothing would fit.
- The update notice opens with a plain sentence (§5.3, P62): signed, same
  key or rotated, "This dapp's contents have been changed by its author.";
  unsigned, "This dapp has changed since you added it." plus the §4.6
  warning "This dapp is not signed by its author.", which an unsigned dapp
  also carries on the consent-sheet header and in the details page's Signing
  key row.
- Copied from the spec: `registry.json` (the `swarm:signing` consent string,
  P55). Already as the spec says: the tile badge "needs a newer Freedom"
  (P43), the activity-log list (P44), `*_requestAccess` 300 s when it opens
  the sheet (P49), quota defaults for a site without a record even with the
  store unavailable (P50), the Files `limits` keys (P51).

## After the spec's 2026-11-20 commits (specVersion 1 at f47d5a6)

Storage and gating as revised by the 2026-11-25 section below.

- **The identity vault is required** (§6.11, §8.1): `identity-keys.js`
  follows `src/main/identity/vault.js`, which gained `onVaultEvent`.
- The order of the 4100 reasons is the spec's: the grant row is checked
  before the lock. The sheet's Add that commits a new or widened row,
  approving a notice, re-adding after a key change, always-allow on, Resume,
  the Agent switches on, raising the cap or an allowance (the storage
  prompt's accept included), the developer setting on, marking a file shared
  in the explorer, and an export the state closes all prompt for unlock first
  (`gateWidening`); a refusal returns the unchanged state with `refused`.
  Narrowing actions and Wipe dev data never prompt.
- Without a vault `dapp_requestCapabilities` and the pane's Add open the
  create-identity step: a broker prompt of kind `create-identity`, for which
  the chrome opens the host's onboarding and answers once it is closed; the
  banner shows **Create
  identity** with "Dapps keep their data under your identity". A dismissal
  is `4100 no_identity`, cached for the document until an identity exists.
  `dapp_getIdentityState` and `identityChanged` (added dapps only); a site
  without a record reads `{ exists: true, locked: false, sealed: false }`.
- Freedom Agent's read switch is plain on/off and `dapp_files_list` names
  `types` like any reader.
- Publication records (§8.6, §10.5): `entry.publications[provider] = { ref,
  at, verified }`, `location: "published"` while any exists;
  `files_setPublication({ name, provider, ref })` (`unknown_provider`,
  `invalid_reference`); the Swarm publish path writes `publications.swarm`
  with `verified: true` on a CID match, and nothing while sealed. `files:changed` carries
  `publication` with its `provider`. The explorer's location column shows
  the provider's name ("Swarm", "Swarm (dapp-reported)") and a click on a
  file name opens the inspector: the Files facts and one group per provider
  with the reference and a `bzz://` link.
- A Swarm feed or SOC write that ran under always-allow no longer resets the
  vault's idle timer (`meta.approval === 'auto'`; providers/swarm.md §10
  item 11, P79); a write the user approved on its prompt still does.
- Harness: without a vault the dapps specs run on a stand-in identity
  (test mode, or `FREEDOM_TEST_IDENTITY=stub` in an unpackaged build for the
  live project, no vault file: unlocked, deterministic keys);
  `FREEDOM_TEST_IDENTITY=real` or the `seedVault` fixture option turn the
  real vault on. `test-e2e/dapps-identity.spec.js` covers the create-identity
  step, the Add-time unlock, lock and unlock prompts, the cached dismissal,
  `identityChanged`, the locked Safe section and the sealed explorer.
  `dapps-store-warning.spec.js` is skipped: the surface it covered is gone.
- Not done: the delete-vault sentence of §10.6. Upstream v0.8.8 has no
  user-facing delete-vault screen (the only `deleteVault` call is the
  onboarding's Touch ID clean-up), so there is nothing to add it to yet
  (FEEDBACK row 65).

## After the spec's 2026-11-25 commit (0a24a23, P81–P86)

- **Safe** (`safe:store`, providers/safe.md) is a provider of its own: a
  key-value store per dapp, JSON or bytes, 64 MB, 8 MB per value, 1 000 keys.
  Every call but `safe_getQuota` and `safe_unsubscribe` needs the vault
  unlocked; the activity log has the action and the size, never the key; no
  Agent access; not in the explorer.
- **Files** is one pool without roots (`files:own`, `files:read`). Every file
  has an author and a mark, `shared` or `private`; a new one is shared unless
  its writer says otherwise. `author: "self"` lists both marks; every other
  query names `types` and sees shared files only; another author's private
  file is `not_found` and raises nothing. Only a sealed vault gates Files.
  A mark change is `visibility` to the author and `created` or `deleted` to
  everyone else. One allowance covers both marks.
- **A dismissed unlock** is cached for the document until the vault unlocks,
  from any source.
- **Agent custody** (§9.2): on a tab Freedom Agent holds, every write is a
  broker prompt of kind `custody-write` (the content for files, the action
  and the size for the safe); the first safe read of a document is
  `custody-safe-read` with the spec's warning, and no `safe:changed` before
  Allow. Refusals are `4100 agent_custody`, also for a Swarm write prompt of
  an added dapp (`approveWrite` in `swarm-provider.js`). No storage prompt
  under custody.
- **A signing-key change** hands nothing to the new signer: on re-add
  (which does not happen if it fails) `safeService.hold` sets the safe aside
  and `filesService.holdDapp` holds the private files and re-attributes the
  shared ones to `user`. Held data is listed as "previous build" with Export
  and Delete, counts against no allowance, and goes with the dapp. While
  sealed the files part is recorded and applied at the next unseal, as is a
  removal.
- **Provider events** `files:changed` and `safe:changed` are withheld while a
  notice is unanswered, the dapp has no valid manifest, or it is paused.
- **The details page** is sections: Dapp, one per provider that is declared,
  held or has data (unknown providers last, ungrantable), Wallet when
  connected, Remove dapp. **The explorer** is one list with author and
  visibility columns, both filters, a mark change per dapp file, the dev
  files under their own heading, held files apart.
- **Exports** (`dapp-export.js`) write a folder with one file per key or file
  and an `index.json` that says what each is.
- Corrected on the way: a relinquish or revoke ends the dapp's subscriptions
  in every tab; an unlock that settles a prompt from elsewhere tells the
  chrome to close it; Clear on one log while sealed no longer takes the
  others; the page shim waits as long as a prompt does.

## After the spec's evening commits of 2026-11-25 (cfa0a9f, c5051f6)

- **Sealed: nothing connects** (§6.11). Until the first unlock of a session an
  added dapp's every call beyond the public tier waits on the unlock prompt
  first (`requireSessionUnlock` in core.js): `dapp_requestCapabilities`, a
  silent reconnect included, after any unanswered notice; `dapp_relinquish`
  and `dapp_cancelJob`; Safe and Files as before. The Swarm and Radicle
  chrome paths ask `dapps:await-unseal` (preload `dapps.awaitUnseal`) before
  an added dapp's call that needs the connection, so the prompt goes through
  the same broker, bound to its tab and drawn over the dApps pane; main
  refuses such a call `4100 locked` if it still arrives sealed
  (`shippedCallRefusal` with `needsConnection`, false only for
  `swarm_unsubscribe`; only `radicle_getCapabilities` is tier-free).
- **The indicator** reads **dApp** (**d** below 720 px), purple
  `--dapp-connected` (`#8b5cf6`, variables.css) when connected and grey
  otherwise, with the dot for a waiting request, update or first unlock; its
  accessible name says the state. The show-indicator setting is gone.
- **The pane** is titled dApps: the banner (a **Locked** state with
  **Unlock** for an added dapp while sealed), then Summary, Dapps, Settings
  and Developer settings under headers that fold, kept per profile in the
  chrome's localStorage (`freedom.dappsPane.sections`). The Dapps list comes
  from `summary().dapps`, marked `connected` while the dapp is connected in
  an open tab. Total dapp storage moved to Settings.
- **The activity log** holds a dapp's calls only: the user's Add, ticks,
  pause, resume, revoke and update approval make no entry (§6.12).
- **Custody prompts** carry `cut: true` when the text preview stops at 2 000
  characters; other bytes show their type and size only.
- **A refused re-add** after a key change keeps the warning and says why;
  the removal confirm names a previous identity's safe with its size and
  says it cannot be exported.

## After the spec's commit of 2026-11-26 (9bd4382)

Earlier sections describe the activity log, the Agent log, the **Locked**
banner and the sealed explorer as they were; this section replaces them.

- **Sealed: unlock first** (§6.11, §10.7). Before the first unlock of a
  session the pane, `freedom://dapps`, the details pages, `freedom://files`
  and `freedom://dapps/log` show the unlock screen and nothing else. The pane
  draws it from `summary()`, which answers `{ sealed, identity }` alone; the
  pages ask `dapps:identity-state` before anything else. Main refuses every
  surface channel while sealed (`surface()` in core.js: `{ refused: 'locked',
  sealed: true }`, lists empty), the narrowing ones included; `dapps:list`
  still answers the chrome, which needs the added keys for the shipped prompt
  screens. A site without a record still gets its consent sheet, drawn over
  the screen. The banner's **Locked** state is gone. The files part of a
  removal is deferred only for a damaged index now, since nothing can be
  removed while sealed.
- **A build check before the first unlock is held** (§5.2). `checkSite`
  keeps the result in `heldChecks` instead of reconciling; `applyHeldChecks`
  raises the notice, withdraws what it withdraws and logs it at the unlock,
  before the prompts waiting on it are settled. A call that waited checks its
  other `4100` conditions again (`requireUnlock` resolves true when it
  waited), so it is refused `update_pending` rather than answered.
- **The log store** (§6.12, `activity-log.js`). One store under
  `dapp-log/<store id>/`, one file per session, encrypted under the files key;
  the per-dapp ring buffers in `dapp-activity/` are dropped at the first
  unlock. A session opens at the first unlock (`sync`) and ends at exit
  (`endSession` on `before-quit`); writes are batched for 150 ms. Entries are
  `dapp`, `change`, `agent` or `session`. Sessions untouched for 90 days are
  pruned when the next one opens.
  - **Visits.** `syncVisits` (core.js) runs on every `broadcastChanged` and
    document load: a connected document of an added dapp has an open visit;
    it ends on navigation, pause, removal, a pending notice or exit. A visit
    with no entry is still recorded. A call with no open visit (a wallet
    transaction from a dapp never connected) opens one of its own.
  - **Dapp entries** carry `dapp` (key, name, version at that time), `visit`,
    `provider`, `action` (the method name), `target`, `size`, `via`,
    `outcome`, `detail`, and `count` / `until` when folded. Files and Safe are
    recorded in `handleFiles` / `handleSafe` (`filesLogShape`, `logFailure`);
    Swarm and Radicle in their execute handlers through `activityShape` and
    `recordShippedActivity`; a wallet transaction in `tx-recorder.js`.
    Refused per-call prompts of Swarm and Radicle are drawn by the chrome, so
    it reports them (`dapps:shipped-refused`, chrome-only) and main names the
    dapp from the tab and the target from the provider's own table.
  - **What makes an entry.** `ok`; `refused` (a custody decline, a refused
    per-call prompt); `failed` (`4900`, `-32603` after the call was
    authorised); `limited` (`4300`, `-32005`, no `via`). A call rejected for
    its parameters, a grant, a pause, a notice or the lock makes none.
  - **Shared-folder reads** (`files_read`, `files_readJson`, `files_stat` of
    another author's file; `files_list` and `files_subscribe` not on
    `author: "self"`) fold per visit, action and file type with counts of
    files and authors and no file name; listings keep the first 20 patterns.
  - **Folding** is in `recordCall`: the same action, target, `via` and
    outcome fold with a count and the summed size; failed and limited calls
    fold without a target; past 200 targeted entries per provider in a visit,
    or 2 000 in a day, further calls fold by action and `via`; past 100
    visits of a dapp in a day the further ones are one folded row.
  - **Change entries** are written by `logChange` wherever the user or the
    host acts: add, remove, grant, revoke, relinquish (`by: dapp`),
    always-allow, a declined sheet (added dapps only), pause and resume,
    notices raised, approved, declined and acknowledged, a rotation, a
    re-add, allowance and pool cap, safe deletions (never a key), exports,
    the explorer's file actions (folded), Radicle unseed, wallet disconnect,
    the developer setting, dev wipe, and both clears.
  - **Agent entries**: a switch change; each shared file listed, read or
    added, in a group per conversation (`agent-files.js`); each prompt
    answered on a tab the Agent held, in a group per stretch
    (`custodyGroup`). A custody write is one dapp entry with
    `via: "custody"` that also carries the group.
  - **Clears.** Clear on a details page stores `logClearedAt` in the dapp's
    record and breaks the open folds; the page lists entries since the later
    of that and `addedAt`. Clear on the log page deletes the store and opens
    a new one with a "log cleared" entry under the session's start. Wipe dev
    data strips `dev:` entries from every session. Removing a dapp leaves its
    entries.
- **Three views of the store.** `dapps:get` carries the dapp's visits
  (`dappActivity`); `dapps:log-session` the current session for the pane's
  **Session log** section (fifth header, open at first use);
  `dapps:log-sessions` every session for `freedom://dapps/log`
  (`dapps.html#log`), with filters by dapp, type and provider and **Clear**.
  All three are drawn by `src/renderer/pages/scripts/dapp-log-view.js`, a
  classic script the chrome and the pages both load. Row colours are tokens:
  `--dapp-connected`, `--dapp-log-change`, `--dapp-log-agent`, in
  `variables.css` and `pages/styles/theme.css`.
- **The Agent log is gone** from `freedom://files`; the page links to the
  session log.

## After the spec's feedback round 11 (5d64e75)

- **Outcomes by code** (§6.12): `refused` is a `4001` on the call's own
  prompt and `4100 agent_custody`; `failed` is `4900` and `-32603`, plus any
  reason a provider's table names (`shippedFailure(error, ['announce_failed'])`
  for Radicle's COB writes); `limited` is `4300` and `-32005`, with no `via`.
  A declined storage prompt is `limited` with `dapp_quota`.
- **Files calls fold only while the resulting mark is the same**
  (`recordCall`'s `mark`): a write, copy or `setVisibility` that leaves another
  mark starts a new entry. Other details are the last call's.
- **An Agent listing is one entry** with its patterns and the number of files
  returned (`recordAgent({ listing })`); reads and adds stay one per file.
- A wallet entry is made when the transaction is sent; a visit's entries are
  oldest first in the session log; an unanswered notice waits for the unlock.

The spec's commit 1570405 (six state colours, the state table with exact
banner labels, "dApp" in every string shown to the user) is followed from the
next section on; launcher badges by state land with the pages.

## After the agreed mocks (2026-11-28): stage 1, states, wording, the pane, the two screens

Built from the agreed boards `S1-Pane`, `S2-States`, `S3-Unlock` and
`Pane-NoIdentity` and the spec's rows S18, S19 and S20 (FEEDBACK rows 85–89).
Where a board and the spec differ the board was followed. The sheet, the
notices and the prompts (stage 2) and the pages (stage 3) keep their first-pass
look; only their wording and what the changes below needed was touched.

- **States** (§10.1). `dapp-state.js` holds the six colours with their fixed
  values and the table of thirteen states in order; `resolveState(facts)` is
  the first true row, `resolveMark(facts)` the same away from a tab (null for
  an added dapp open in no tab with nothing else true of it). `core.js`
  gathers the facts (`recordFacts`, plus the tab's waiting prompt and whether
  Freedom Agent holds it) and sends the result as `state: { id, colour, label,
  helper, action, actionLabel }` on `dapps:site-state`, and as `state: { id,
  colour, label } | null` on every row of `summary().dapps` and every tile of
  `dapps:list`. Provider unavailable reads `shipped.providerStatuses` and the
  stores' own status for the providers the dapp holds a grant under. The
  renderer decides nothing: it paints `data-colour` and the label.
- **The indicator** is shown on every dapp-scheme and `dev:` tab (grey there
  without a valid manifest, so a dev origin with no manifest now has it), in
  the state's colour, with the state's label as its accessible name. The
  waiting dot is gone.
- **The banner**: tinted by the state's colour; a dot, the exact label, the
  helper line and the state's one action as an arrow button (Create identity,
  Unlock, Review, Show, Add); above it the dapp's icon, key and name (the
  version once added, the **DEV** tag for a `dev:` dapp) and three icon
  buttons, Details, Pause or Resume, Files, enabled for every added dapp and
  disabled before. A site that is not a dapp has the state row alone.
  Missing and invalid manifests are one state, **Error reading this dApp**,
  with no action: the indicator opens the notice.
- **No identity is a screen** (§10.7). `summary()` answers `{ noIdentity,
  identity }` alone and the pane draws the create identity screen (Create
  identity, Import a recovery phrase: `showOnboardingImport` in
  `onboarding.js`); `surface()` refuses every surface channel `{ refused:
  'no_identity', noIdentity: true }` (lists empty), as it does `locked` while
  sealed. The pages ask `dapps:identity-state` first and show a plain version
  of the screen; their button asks the chrome for the onboarding through
  `dapps:request-identity` (a `create-identity` broker prompt). In the first
  two states the pane has no banner.
- **The unlock screen** is the same block: a padlock, **Locked**, one line,
  **Unlock**. After the first unlock a locked vault closes nothing and the
  Summary has no lock line; widening controls prompt as before.
- **The pane**: Summary is three figure tiles (the first opens
  `freedom://dapps`, the third `freedom://files`; no counts, no links row, no
  identity or previous-identity line); the dApps list has a state dot over
  each icon and the **DEV** tag beside a `dev:` dapp's name, with no
  Development heading; Settings are rows with the chrome's pill toggles, an
  (i) that opens a blue note, **Total dApp storage** and **Dismissed messages
  → Restore**; Developer settings carries the yellow **DEV** tag on its header
  while the setting is on and a row "n dev dApps · bytes" with **Wipe dev
  data** (`summary().dev`).
- **The session log** is drawn as a terminal by `dapp-log-view.js` in all
  three places: one monospace line per row (time, the type in a word and its
  colour, what happened), a visit opening to one line per call. Its first
  line in the pane is "› view previous session logs". Agent rows use the
  state blue.
- **Dismissed notes**. A standing note is made with `standingNote(id, text)`
  (`dapps-notes.js`): a blue box with a small X. Main keeps the dismissed ids
  per profile in `dapp-ui.json` (`dapps:notes`, `dapps:dismiss-note`, both
  open to the pages; `dapps:restore-notes`, chrome only) and sends them with
  the summary. Nothing in the pane at rest is a standing note yet: the
  mechanism is there for the sheets and pages.
- **Wording**: every string the host shows says dApp / dApps, the pages'
  included; `registry.json` is the spec's with the agreed consent strings
  ("Store private data for this dApp", "Publish from your node", "Create and
  update Feeds", "Read, write and comment as you", …) and their (i) lines as
  `info` (the registry called it `mandatoryDisclosure` until S23). Method names, reasons and error messages to pages are
  unchanged.
- **Tokens** (`variables.css`): `--dapp-state-*` for the six colours,
  `--dapp-term-bg`, and `--hover`, `--badge-warn-bg`, `--warn-accent`, which
  `dapps.css` and `sidebar.css` painted from and nothing defined.
- **Data for the pages**: `tileFor().state` and `realm`, `summary().dev`,
  `devSummary` on `dapps:files-list` (the development pool's usage).

## After the agreed mocks (2026-11-28): stage 2, the sheet, the notices and every prompt

Built from the agreed boards `S4-Sheet`, `R2-06A` to `R2-11A`, `Prompt-Unlock`,
`R2-13A`, `R2-14D`, `R2-21A` and `R2-16R` (FEEDBACK rows 90–92, 98–108, 111).
Where a board and the spec differ the board was followed. The pages were
left for stage 3 (the next section).

- **One sub-screen** (`#sidebar-dapp-sheet`): the chrome's sub-screen header;
  a header naming the dApp (icon, name with the **DEV** tag for a `dev:` dApp,
  a line saying what the sheet is about, the key with a copy button, tags:
  signed or unsigned, the version, **Agent in control**); a body built by
  `dapps-sheet.js` from what main sent (a provider's tag, a permission row
  with its toggle, a list under a heading, the label and value table, the
  warning boxes, the content block, the allowance slider, the Remove dApp
  table); two buttons. Every sheet ignores its buttons for 500 ms after it
  appears, as the shipped approvals do (`PROMPT_ARM_DELAY_MS`).
- **The consent sheet** (§6.5). Main sends each row with `group`
  (`requested` or `existing`), `on`, `locked`, and `isNew`; the renderer
  paints them. A first sheet is one list, **Requested permissions**, each
  row tagged with its provider, its toggle **on**, the manifest's `why`
  beneath and the registry's disclosure behind an (i). A later sheet is
  titled **Permissions update**: **Existing permissions** is every row the
  dApp holds (the ones the request did not name too), on, without the `why`;
  switched off, a row is revoked on the answer. **Requested permissions**,
  with a green "new" tag, is what it asks for and does not hold. A held row
  left on is not written again, so its always-allow and its pause stay; a
  row asked for with another scope and switched off keeps what is held.
  Footer **Decline** / **Add**. There is no always-allow on a sheet: an
  answer that carries one is granted without it (`applyAdd`), and the
  provider's `sheetNote` (the postage line) is no longer sent.
- **Sheet edges** (§4.2, §4.3, §4.6). An unsigned dApp has a red
  **unsigned** tag and, after the list, one amber box with a line per issue:
  "Not signed by its author", then the marker for a manifest that asks for a
  newer specification. `host-releases.js` keeps the host's own releases with
  the specVersion each implements: the marker is "Requires Freedom Browser
  v<release>^" when the table names a release with that specification and
  "Requires Freedom BrowserSpec v<n>." when it does not (always, today: a
  build knows no release newer than itself). The **Update Freedom** state's
  helper is the same function. A row of a provider this host does not have
  is tagged **Other** under the warning sign, reads the manifest's capability
  name, and has only its toggle disabled (off, `locked`); its (i) names the
  provider. A first sheet lists the manifest's such rows whether or not the
  request named them.
- **The update notice** (§5.3): titled **Update**; a table with Version,
  Signing ("Same key" with a check, "New key, endorsed by the previous",
  "Not signed") and Build (the new reference shortened, with a copy button;
  its (i) opens "Prev. build: <previous>"); **Requested permissions**, on (the user
  switches off what they refuse; OK grants the rest, without always-allow);
  **Relinquished permissions**, struck. **Decline** / **OK**. Where a changed
  scope resets an always-allow the table says "Auto-approve: turned off".
- **Error reading this dApp** (§5.6), for a missing or an invalid manifest: a
  red box saying which, "Permissions: kept, unused", "Auto-approve: turned
  off", the validation errors, and two buttons: **Dismiss** (acknowledges,
  as OK did) and **Settings ↗** (the details page, in a new tab).
- **Signing key changed** (§5.7): the red warning and **Revoked
  permissions**, the grants the change withdrew (kept in `pending.revoked`
  when the notice is raised), struck. **Remove…** asks on the Remove dApp
  sheet; **Re-add** as before, with a red box under the buttons when the old
  data cannot be set aside.
- **The storage prompt** (files.md §8.8): **More storage**; a table with
  Provider, Action "Increase storage", the file and what is used; a slider
  whose first stop is the current allowance and whose others are the figures
  main offered, resting on the smallest that fits; **Reject** / **Allow**
  (disabled while the slider is on the current allowance).
- **The unlock prompt** (§6.11) is drawn on the sheet, not on the wallet's
  Unlock Vault screen: the dApp's icon, "Unlock your identity", "for <key>",
  Touch ID where the device has it, the password, **Cancel** / **Unlock**.
  The pane's own Unlock and the widening controls use it too (a padlock, and
  the control's label in place of the key). Back is Cancel. A Swarm feed or
  signing write of an added dApp asks for the unlock through
  `dapps:await-unlock` (main's broker, bound to the tab) before its own
  prompt. Sites without a dApp record keep the wallet's screen.
- **Agent custody prompts** (§9.2): **Write a file** (Provider, Action,
  File, Type, Size, Visibility, the content, "First 2,000 of n characters."),
  **Safe write** (Provider, Action with an (i) saying the Agent cannot see
  the key or the value, Size) and **Safe read** (Provider, Action "Read
  values" with an (i) on how long the answer holds, and the two-sentence
  warning). **Reject** / **Allow**. The answer to a Safe read still ends
  with the document as well as with the hold.
- **Per-call prompts** (§6.2). For a dApp added through `window.dapp`, the
  chrome's Swarm and Radicle paths no longer draw the shipped approval
  screens: `swarm-provider.js` and `radicle-provider.js` work out what the
  call says of itself (`dapps-percall.js`: a title, the action, the facts, a
  signed write's text whole) and ask main over `dapps:per-call-prompt`. Main
  names the dApp from the tab, finds the capability from the registry's
  method lists, and raises a `per-call` prompt: a table with **Provider**,
  **Action** (the capability's disclosure behind its (i)), the facts and an
  **Auto-approve** row with a toggle, off. **Reject** / **Allow**. Allow
  with the toggle on sets always-allow for that capability of that dApp in
  the grant and in the shipped store, logs it, and needs the vault open (a
  dismissed unlock runs the call once and leaves it off). No Auto-approve
  row on a tab Freedom Agent holds, nor for `radicle_unseed` of a repository
  no dApp's seed is recorded against (radicle.md §3). A site without a dApp
  record keeps upstream's screens unchanged. `projectGrants` no longer
  re-grants a connection the key already has: that reset the Radicle signing
  grant, the seed records and the auto-approve flags when a later sheet
  added one row.
- **Remove dApp** (§8.4) is asked in the pane. A details page asks its
  window through `dapps:request-remove` (`freedomAPI.dappsRequestRemove`),
  the key-change warning through `window.dapps.requestRemove`; main builds
  the sheet (`removeModel`): one table, **Action: Delete dApp & data**, then
  a row per thing deleted, provider tag, figures, checkbox. Safe keys,
  private files, a previous build and a previous identity's safe are ticked
  and locked; its shared files and stopping the seeding of its repositories
  are unticked. **Cancel** / **Remove**; the removal is
  `removeDappWithAnswers`, as before. `freedom://dapps/<key>/remove` asks
  for the sheet once.
- **Standing note**: "You can update permissions at any time in this dApp's
  settings." on the consent sheets and the update notice, through
  `standingNote('permissions-settings', …)`.
- **Tokens** (`variables.css`): `--dapp-provider-safe|files|swarm|radicle`,
  `--dapp-text-strong`, `--dapp-quote-bar`, `--dapp-row-bg`,
  `--dapp-check-edge`, `--dapp-ok`, `--dapp-warn`.

## After the agreed mocks (2026-11-28): stage 3, the pages

Built from the agreed boards `R2-15A` (launcher), `R2-16D` (details page),
`R2-18A` (session log), `R2-19C` (`freedom://files`) and `R2-20A` (a page while
locked); FEEDBACK rows 109–114 describe an earlier round of them. Where a
board and the spec differ the board was followed, and what the spec requires
that a board has no place for is kept, plainly, in the nearest tile.

- **One kit, one sheet** for the two pages: `pages/scripts/dapps-page-kit.js`
  (a classic script, `window.DappsPageKit`: the stroked icons, a dApp's icon
  with its state dot, the provider tag, the DEV tag, the Settings toggle, the
  small checkbox, a copy button, a ↗ link, a dropdown filter and its menu)
  and `pages/styles/dapps-pages.css`, written from `theme.css`'s tokens and
  the list pages' and Settings' conventions. `theme.css` gained the page
  tokens `--dapp-state-blue|orange|red|grey`, `--dapp-provider-*`,
  `--dapp-term-bg` and `--dapp-quote-bar`. `dapps.html` now allows
  `img-src 'self'` for the chain logos under `assets/chains/`; a dApp's icon
  is still drawn only from a `data:image/` URL.
- **Locked and no identity** (§10.7): every dApps page is the icon, the
  state's name, one line and one button, centred, with no page title.
- **Launcher**: the count, a search over name and key, **Log** (the session
  log, in this tab) and **Files** (a new tab). A tile is a button: the icon at
  80 px with the state dot on it (`tile.state`; its label is the dot's
  accessible name), then name, key and version a line each, **DEV** beside the
  version. No badge, no provider icons, no Development heading; `dev:` dApps
  come after the rest, both by name. Grid `auto-fill, minmax(260px, 1fr)`.
- **Details page**, one screen. The band: icon with state dot, name with
  **signed** / **unsigned** (and **DEV**), key with a copy button, **Pause**
  or **Resume** (`dapps:set-enabled`) and **Launch**. Left, tiles headed by a
  provider tag: **About** (Description as author text, Version, Build and
  Signed by cut short with a copy button and the whole value on hover,
  Homepage ↗, Source ↗, Author, and "Needs spec" when above the host's; each
  only when known), then a tile for each provider the dApp holds a grant or
  data under (`section.holds`), then **Wallet** while one is connected. Right:
  **Permissions**, **Activity log**, **Settings**.
  - **Safe**: bytes and key count, **Export** (or **Unlock** while locked).
    Folded under **Keys**: the key list with Delete, and **Delete all**
    (providers/safe.md §9.2). A previous build's safe and a previous
    identity's are rows beneath.
  - **Files**: used of the allowance, a meter, the file count (a link into the
    explorer filtered to the dApp) with the previous build's size, the split by
    mark, and the **Allowance** chooser (providers/files.md §9.2).
  - **Swarm**: **Published** (the dApp's files with a Swarm publication
    record, `section.published`, a link into the explorer), **Postage used**
    (the bytes of its finished publishes, `swarm.publishedBytes`) and **Feed
    identity**. Its feeds and publish history are folded beneath.
  - **Radicle**: the number seeded, then each repository with **Unseed**.
  - **Wallet**: the account in a pill with the chain's logo and a copy button
    (`shipped.walletAccount`: the address from the wallet's derived wallets,
    the chain from `wallet/chains.js`), and **Disconnect**.
- **Permissions** (`details.permissions`, `permissionRows`): one row per
  capability held and per capability switched off on this page, in registry
  order: provider tag, consent string, (i) where the registry has a
  disclosure, **Auto-approve** for a capability eligible for always-allow, a
  switch. **Off** (`dapps:set-capability`, `on: false`) revokes the grant as
  Revoke did and records the capability with its scope in the grant's `off`
  map (`grants.switchOff`), so the row stays, muted, its checkbox inert.
  **On** grants it again directly (`scopeFor`: the scope it had, never wider than
  the governing manifest declares), with no sheet, behind the unlock prompt
  when the vault is locked; it is refused for a capability that was never
  switched off here, while a notice waits, and once the manifest no longer
  declares it. Any later grant of the capability clears its `off` entry. A
  capability the manifest declares and the user never granted is not listed,
  nor is a provider this host does not have. There is no per-capability pause
  control any more (`dapps:set-capability-enabled` stays; a row left paused by
  an earlier build shows off and switches on).
- **Activity log**: the latest eight visits, drawn by `dapp-log-view.js`'s
  `rowElement` (`visitWord`, `withDay`, `newestFirst`), the latest open, and
  **Session log ↗**. The per-dApp provider filter and **Clear** are gone from
  the page (`dapps:clear-activity` stays).
- **Settings**: **Allow Freedom Agent control** (`dapps:set-agent-control`,
  kept as `agentControl` on the dApp's record, on unless it is `false`; on
  again asks for the unlock). Off: on a tab Freedom Agent holds, every call of
  this dApp that would raise a custody prompt (Safe set, delete and reads,
  every Files write, the per-call prompt of a Swarm or Radicle call) is
  refused at once `4100 agent_custody`, before any unlock prompt, with nothing
  drawn, and logged as refused under custody (one Agent entry per document for
  safe reads, `detail.setting`). **Export this dApp's data** is the whole-dApp
  export; **Remove this dApp** asks in the pane (`dappsRequestRemove`).
- **Session log page**: a search (the dApp's name and key and the row's text,
  every word; `rowMatches`' `search`, `rowSearchText`), **Type** and
  **Provider** dropdowns, **Export** and **Clear all**; no dApp filter. A
  session with nothing left under a filter is not shown. Export
  (`dapps:log-export`, `activity.exportLines`) writes JSON lines to a file the
  user picks: per session, oldest first, a `session` line, a `visit` line per
  visit, a `group` line per Agent group and every entry as stored. Not gated
  by the lock, as Clear is not.
- **`freedom://files`**: one table of both realms (tick box, Name, Author,
  Visibility, Location, Added, Size), a `dev:` author tagged **DEV**; the
  pool's usage in a line under the title with the development pool's beside
  it (`devSummary`); search, **Author** and **Visibility** dropdowns; a
  heading sorts. While rows are ticked: "n selected", **Delete**, **Make
  private**, **Make shared** (`dapps:files-set-visibility-many`: one unlock
  prompt for a selection that shares a private file, `user` and `agent` files
  skipped, a change entry per file), then always **Add** and **Export**
  (the ticked files, or a menu: all, or the ones shown). No inspector (a
  file's type, CID, dates and publication references are its name's tooltip),
  no Storage section, no Agent switches (they are in the pane). Files of a
  previous build are listed beneath under their own heading, with Export and
  Delete; a previous identity's pool is one line above the table.

## After the hands-on pass (2026-11-30): the details page

Asked for by the owner after using the build; where this differs from the
stage 3 section above, this is what the page does now.

- **No title band.** "← All dApps", then the two columns. The **About** tile
  is always first and names the dApp: the icon with its state dot, the name
  (one line, cut with an ellipsis, whole in its title) with **signed** /
  **unsigned** and **DEV**, the key in monospace with its copy button, then
  **Pause** (or **Resume**) and **Launch** at equal width, then the About
  lines. The ids and hooks are the band's (`#d-icon`, `#d-name`, `#d-tags`,
  `#d-key`, `#d-pause`, `#d-launch`, `dapp-pause`, `dapp-launch`,
  `dapp-signed`); the head is `data-test="dapp-about-head"`. It is built with
  the tile on every draw, so nothing of it is in `dapps.html`.
- **Terminal boxes in tiles** (`.dp-tterm`, on the Activity log's `.dp-term`
  and `.dlog`): `termBox`, `termActions` and `termPart` in `dapps.js`, the
  kit's `termLink` for an underlined word that acts. A line too long for the
  340 px column wraps under itself, indented, before a ` · `.
- **Safe**: no Keys fold. While there are keys, a terminal box
  (`safe-term`): one line per key in columns (name, kind, size) ending
  `[copy | delete]`, and `[delete all]` last, in the danger colour, with its
  confirm. Locked, the box names no key: one muted line and `[delete all]`,
  which narrows and so stays through a lock (providers/safe.md §9.2).
  **copy** is `dapps:safe-copy` (`freedomAPI.safeCopy(key, name)`): main reads
  the value and writes the clipboard itself (`clipboard.writeText`), compact
  JSON for a JSON value, a JSON string as its bare text, base64 for bytes,
  and answers `{ ok, kind, size }` only, so no value reaches the page. It
  asks for the unlock first as the export does, is refused while sealed, is
  not logged, and is in the dApps pages' tier of `ipc-sender-policy.js`, so a
  dApp's own page cannot call it. This differs from providers/safe.md, which
  has the details page give no value at all. The word reads "copied" for a
  moment.
- **Files**: no split by mark and no Allowance row. The allowance in
  "425 KB of 1 GB" is a small field (`#d-allowance`, `dapp-allowance`) with
  two stacked arrows (`dapp-allowance-up`, `-down`): the next larger and the
  next smaller preset (1, 2, 4, 8 GB), never above the pool cap, a figure
  that is no preset stepping to the nearest one, an arrow disabled at the
  end of the range (`allowanceSteps` in the kit). It calls
  `dapps:files-set-allowance` as the chooser did and keeps its tooltip.
- **The usage bar** drew nothing for small usage: its width was the share
  rounded to a whole percent. `meterWidth(used, total)` (the kit, and
  `lib/dapps-sheet.js` for the pane) gives `max(3px, <share>%)` for anything
  used at all. The pane's **Files storage** meter had a floor of 1% of its
  tile, about a pixel, and uses the same sum now. The figures the bar is
  drawn from do not depend on the lock, and it measures the same locked and
  unlocked.
- **Swarm**: a missing **Feed identity** reads `-` (its mode is in the row's
  title). The feed store keeps an identity as a mode and a key index, not an
  address: `shipped.swarmDetails` takes the address from a feed the identity
  owns (stored, so it shows while the vault is locked), and where it has no
  feed yet `dapps:get` asks `shipped.swarmIdentityAddress`, which derives it
  from the vault and gives nothing while that is locked. No fold: a terminal box (`swarm-term`) with a line per feed, `feed
  <name> · index <n> · updated <time>` (the name a link to its `bzz://`
  reference), then a line per publish, `<reference> <size> · <time>` and its
  status when not completed (the reference a link to `bzz://<reference>/`).
  `shipped.swarmDetails` now reads the feed store's `lastUpdated`; the store
  keeps no index, so `index` reads `-`.
- **Radicle**: nothing seeded reads `-`.
- **Greyed tiles**: `section.active` (main) is whether a capability of that
  provider is held and enabled. A tile that is not active has the class
  `idle` (`data-active="false"`): its tag, figures and text in the muted ink
  and its bar grey, on the translucent ground; its buttons and links keep
  their own ink and work. About and Wallet have no such state.
- **The address bar's dApp label** sat at a fixed `right: 60px`, a slot away
  from the star whether or not another icon was showing (and flush against
  the permission icon when one was). It now takes the slot beside the star,
  6 px from it as the other trailing icons are from each other, and moves a
  slot left for each of the permission, pop-up-blocked and GitHub-bridge
  icons that shows; the input's right padding is worked out from the same
  variables (`--dapp-indicator-right`, `--dapp-indicator-width`), so a long
  URL stops short of the label.

## After the hands-on pass (2026-11-30): freedom://files

Asked for by the owner after using the build; where this differs from the
stage 3 section above, this is what the page does now.

- **The toolbar.** **Add** and **Export**, always, and nothing else of its
  own (see "No tick boxes" below for what the first round of this pass still
  had there). **Make private** and **Make shared** are gone from the page
  (`dapps:files-set-visibility-many` stays: a row's menu calls it with the
  one file). **Add** and **Export** are plain toolbar buttons (Add was
  green and Export accent blue for a while; both went back to the buttons'
  own ink).
- **Location takes over Visibility.** No Visibility column. The Location
  cell is icons (`kit.placeIcon`, `.dp-place[data-place]`, `placesOf` in
  `files.js`): the Swarm icon in `--dapp-provider-swarm` for a Swarm
  publication record, the Radicle icon in `--dapp-provider-radicle` for a
  Radicle one, then a padlock in `--dapp-state-blue` for a private file. Each
  is `role="img"` with its name as label and title ("On Swarm", "Private");
  a record the dApp wrote reads "On Swarm · dApp-reported" there. A shared
  file with no record has no icon and the cell is labelled "On this device".
  The row carries `data-location` (`swarm private`, `device`, …). The
  heading sorts private first, then published, then local. The toolbar's
  dropdown is **Location** (`files-location`): All, **Private**, **Swarm**,
  **Radicle** (each with the column's icon, from `kit.PLACES`) and **This
  device** (shared, with no record); a private file on Swarm is under both.
  Files has no Radicle record in this revision (`PUBLICATION_PROVIDERS`), so
  the Radicle choice lists no file: it lists the repositories (below).
- **A row's menu.** A last column with a "⋯" button (`files-more`,
  `.dp-morebtn`) opens the kit's menu (`showMenu` with `float: true`: placed
  against the window by `floatPosition`, above the button when there is no
  room beneath, so the table's rounded edge does not clip it; it closes on
  Escape, a click elsewhere, a scroll, and when the list is redrawn). The
  kit's menu items gained `code`, `disabled`, `title`, `tone` and `test`.
  - **Mark `shared`** / **Mark `private`** (`files-row-mark`), whichever
    applies, the mark set as code (`.dp-code`). It is `remarkFiles` in main
    as the bulk buttons were: only a dApp's file has a mark, sharing a
    private file asks for the unlock in the pane, and a refusal shows as the
    mark that stayed. On a `user` or `agent` file the line is disabled, with
    the reason as its title.
  - **Publish to Swarm** (`files-row-publish`). `dapps:files-stage-publish`
    (the dApps pages' tier; behind the export's gate, `gateUnsealed`, for
    either mark; refused `private_window` from a private window) reads the
    file from the pool and stages a plaintext copy (`dapps/plain-copies.js`):
    the only file of a fresh 0700 directory under one per-launch directory
    in `<userData>/tmp`, named by its portable name, mode 0600, with
    `{ id, path, name, size, type, author, realm, cid, page, expiresAt }`
    kept in main. The page is answered `{ ok, id }` (32 random bytes, hex)
    and opens `freedom://publish/staged/<id>`, which the chrome routes to the
    publish page as `#staged/<id>` (a `freedom://` address carries a page's
    fragment as a sub-path; the page reads `#staged=<id>` too). An id is
    single use, expires after ten minutes (its file is deleted then, on a
    timer), and resolves for the publish page alone: a redeem from another
    page spends it. Everything is deleted on quit, and what a crash left is
    deleted by the next launch's first copy.
    The publish page (`publish.js`), on load and on `hashchange`, takes the
    id out of its address and asks `swarm:staged-info`, which answers
    `{ name, size }` or nothing; it then shows the staged view
    (`#publish-staged`) where the text view goes: the name, the size,
    **Publish** and **Cancel**. Cancel (`swarm:discard-staged`) deletes the
    copy and returns to the three cards. Publish runs the page's readiness
    check, then `swarm:publish-staged`: refused in a private window, it
    redeems the id, publishes the copy through `publishFile` with the
    history entry of a picked file (named by the file's name, the user's
    origin; the pool's recorded type is passed as the content type), deletes
    the copy whatever came of it, and answers the shape of
    `swarm:publish-file`. The three channels are a tier of their own in
    `ipc-sender-policy.js` (`PUBLISH_PAGE`: the top frame of `publish.html`),
    and the handlers ask the policy which page is calling
    (`internalPageFileOf`). On success `core.onUserPublished` writes a
    verified `swarm` record on that file (`filesService.userSetPublication`)
    only if its CID is still the staged one, logs `file-published` and tells
    the pages, so the explorer shows the Swarm icon.
  - **Copy** (`files-row-copy`) puts the file itself on the system
    clipboard. `dapps:files-copy` (the dApps pages' tier, the export's gate)
    writes a plaintext copy in the same per-launch area and names it on the
    clipboard as a file (`dapps/file-clipboard.js`, one `clipboard.write`):
    `public.file-url` on macOS, `FileNameW` on Windows, `text/uri-list` with
    `x-special/gnome-copied-files` on Linux. Where that fails the answer is
    `refused: 'clipboard_unavailable'`, which the page shows; text is never
    copied instead. The clipboard holds a reference, so the copy stays until
    the next Copy replaces it or the app quits. The page gets
    `{ ok, name, size }`, never a path or the bytes, and the row's button
    shows a check for a moment. Logged as `file-copied` with the file's
    name, size and mark.
- **The two usage figures are on one line.** The development pool's box
  (`.dp-dev-usage`) is an inline flex box whose first item is the DEV tag, so
  the box sat on the line by the tag's baseline and its figures hung lower
  than the pool's. The line is `.dp-sub.dp-usage` now (a flex row aligned on
  baselines); the figures are their own item (`.dp-dev-figures`,
  `align-self: baseline`), which makes them, not the tag, what the box sits
  by, and the tag stays centred on them.
- **No tick boxes; Delete is in the row's menu.** The tick-box column, the
  select-all box, "n selected", the toolbar's **Delete** and its divider are
  gone, with their state in `files.js` and their rules in the sheet
  (`.pick`, `tr.sel`, `.dp-selection`, `.dp-selcount`, `.dp-vrule`); a click
  on a row does nothing. Every menu ends with **Delete** (`files-row-delete`)
  after a rule, in the danger colour: the kit's menu items gained
  `{ separator: true }` (`.dp-menu-sep`, `role="separator"`) and
  `tone: 'danger'` (`data-tone`, set with or without an icon now). On a file
  it is the confirm the toolbar's Delete had, for the one file, and
  `dapps:files-delete` as before. **Export** asks which: all the files, or
  the files shown while a filter or the search leaves fewer; there is no
  selection to export.
- **A first column of icons** (`th.kind`, `td.kind`): what the row is.
  `kit.fileKind(type, name)` is pure and answers one of `image`, `video`,
  `audio`, `pdf`, `archive`, `code`, `text`, `sheet`, `file`: the media type
  decides (its parameters and case aside; `+json` and `+xml` suffixes and
  `text/x-<language>` are code, Markdown and word-processor types are text,
  CSV and spreadsheet types are a sheet); where it names none of these
  (no type, `application/octet-stream`, a type of no family here) the name's
  extension does; plain text is refined by an extension that is itself a
  kind of text (`.js` code, `.csv` a sheet) and stays text otherwise,
  whatever the name claims. `kit.fileIcon(kind)` draws it
  (`.dp-ficon[data-kind]`, `role="img"`, labelled "Image", "Document", …)
  from `kit.FILE_KINDS` and nine icons added to the kit's set in its stroke
  style (`file`, `text`, `pdf`, `image`, `video`, `audio`, `archive`, `code`,
  `sheet`; the set is exported as `kit.ICONS` for the unit test), 18 px in
  the row. Each family has a muted tint, a token with a value per theme in
  `theme.css` (`--dapp-file-folder|image|video|audio|pdf|archive|code|text|
  sheet`); a generic file is the muted ink.
- **Repositories are folders.** `dapps:files-list` (async now) answers
  `repos` beside `items`: `{ rid, name, author, realm }` for every seed
  record of every added dApp (`seededRepoRows`: `seedsOf` over the store's
  records, so a repository seeded by hand, which has no record, is not
  there). `name` is the repository's name when the node knows it and null
  otherwise: `seededRepoNames` asks the embedded node's seeded list (what
  `radicle_listSeededRepos` answers) only while Radicle is on for the profile
  and running, waits at most 1.5 s for it, and keeps a name without control
  or format characters, cut at 120. Nothing counts a repository: the usage
  line is files only, and Export never writes one. The list is empty while
  the surfaces are closed. On the page a repository is a row of the one
  table (`files-folder-row`, `data-rid`, `data-location="radicle"`): the
  folder icon; its name, or its `rad:` id while it has none, as a link
  (`files-folder-open`) that opens the repository's page in a new tab
  (`openInNewTab(rid)`, as a `rad:` Source does on the details page); the
  dApp that seeded it under Author; the Radicle icon under Location; its
  `rad:` id as the row's tooltip. Added and Size are empty: main keeps
  neither when a repository was seeded (a seed record is the RID alone) nor
  its size. It is found by the search (name, id, author), the Author filter
  and the Location filter's **Radicle**, and sorts among the files (with no
  date it is the oldest, with no size the smallest). Its menu is **Open**,
  **Copy** (the `rad:` id as text, `clipboard:copy-text`, with the row's
  check) and **Delete**: a confirm that says it stops seeding the
  repository on this node, then `dapps:radicle-unseed`, the details page's
  **Unseed** unchanged (the dApp's own `radicle_unseed` as the user's act,
  the seed record dropped, a `provider-control` change logged). A refusal
  from Radicle (the node not running) leaves the row and says so. No Mark
  and no Publish to Swarm.
- **Author is an icon and one word**, in three kinds (`authorCell`,
  `td[data-who]`, `.dp-who`, `.dp-who-word`). A file the user added: a person
  (`user`, new in the kit's set) and **User**. A file the Agent added: the
  chrome's own Agent glyph (the toolbar button's three sparks in
  `index.html`, path for path and at its stroke; `agent` in the kit, which a
  unit test holds to the chrome's markup) in the Agent's blue, and
  **Agent**. A dApp's file or folder: the dApp's small icon and the literal
  word **dApp**, never its name, with no DEV tag; the name, with "(DEV)"
  for a `dev:` dApp, is the title and accessible name of the link
  (`a.dp-who`, `files-author-link`) that icon and word are. A ↗ after the
  word (`.dp-who-go`) shows on hover and on keyboard focus (it keeps its
  place while hidden), and the link opens `freedom://dapps/<key>` in a new
  tab. User and Agent cells are plain: no link, no arrow, no tooltip. The
  icons are one box (18 px), so the words line up down the column. A file
  whose dApp is no longer added has the monogram of its key and **dApp**,
  named by the key, and no link. The row carries `data-realm`. The Author
  dropdown is unchanged ("You", "Freedom Agent", each dApp by name); the
  search matches a dApp's name and the cell's word. The Author column gave
  most of its width to Name.
- **One Filter, a sort that clears, folders first, DEV after the name**
  (2026-12-01; this replaces what the items above say of the Author and
  Location dropdowns, of the sort's clicks and of the DEV tag).
  - The toolbar has one dropdown, **Filter** (`files-filter`), where
    **Author** and **Location** were. Its menu: **All** (`data-value=""`,
    on while neither group is set); a heading **Author**, then each author
    with a row here, by name, as the Author dropdown listed them
    (`author:<key>`); a heading **Location**, then **Private**, **Swarm**,
    **Radicle** with the column's icons and tints and **Files (shared)** (the first of them reads **Files (private)**)
    (`place:private|swarm|radicle|device`). One author and one place can be
    on together, each group single-choice; the item that is on clears its
    group; All clears both (`kit.pickFilter`, pure). The button reads
    "All", or what is on joined by " · " ("Files check · Private"), and
    carries `data-author` and `data-place` (empty while none). The Author
    heading is left out while no author has a row. `freedom://files/author/
    <key>` sets the author as before. The kit's menu gained
    `{ heading: 'Author' }`: `.dp-menu-h`, the small uppercase header of
    `.dp-sh`, no item (`aria-hidden`), inside a `role="group"`
    (`.dp-menu-group`) it names, which holds the items up to the next
    heading or rule. `kit.dropdown` gained `summary`: the choice is the
    caller's, `options()` answers the menu's items with their own `on`, and
    the button reads `summary()`; it answers its `trigger` too.
  - A heading has three states (`kit.nextSort`, pure): ascending,
    descending, then none: no arrow, no `aria-sort`, the list's own order.
    Another heading starts ascending.
  - The list's own order is folders first (`kit.foldersFirst`), then the
    files, newest first; folders, having no date, are by name. A chosen
    heading orders folders and files together, as before.
  - A row of the development realm (`data-realm="dev"`: a file in the
    development pool, whoever added it, or a folder a `dev:` dApp seeded)
    has the yellow DEV tag (`kit.devTag()`, `files-row-dev`) right after
    its name (`nameCell`, `td.name`, `.dp-name`, `.dp-name-text`). The Name
    cell keeps to its column now (`max-width: 0` on the cell), so a name
    too long for it is cut short with an ellipsis before the tag, which
    does not shrink; it no longer widens the column. The Author cell is
    unchanged. This is the tag SPEC §10.8 asks for on a `dev:` file, which
    the list did not show before.
- **Where this differs from the specification:** SPEC §10.5 has Export write
  the selected files: there is no selection. §10.5's author column names the
  author; a dApp's cell reads "dApp" and names it on hover. §10.5 lets a provider onto the page
  through its four slots alone and providers/radicle.md §9.3 says Radicle
  has none: the folders are rows, with verbs, that neither describes.
  providers/radicle.md §9.2 lists a seeded repository with its name and
  replication state on the details page: the name is on this page now, and
  the details page still lists the RID alone.
- **Not checked by hand here:** a paste into Finder, Explorer or a Linux
  file manager. On macOS the pasteboard was read back after the app's own
  write and gives the file's URL to a reader of file URLs, and the legacy
  file-name list with it; the Windows and Linux formats are written as their
  platforms document them and have not been run.

## After the hands-on pass (2026-12-01): the activity log

Asked for by the owner after using the build; where this differs from the
sections above (the three views of the store, the terminal drawing, the
session log page), this is what the log does now. The store, its entries'
`type` (`dapp`, `change`, `agent`, `session`) and the export are unchanged:
the wording and the five types below are the drawing's
(`src/renderer/pages/scripts/dapp-log-view.js`), in all three places.

- **The line.** Time, a type word, then **who: action**:
  `14:40  settings   User: paused Swarm Radio`. `rowParts` gives a row its
  type, its actor and its words; `rowText` is the whole line as text (what
  the search reads and the unit tests pin); `rowElement` draws it. No line
  says "change" and none ends with "· you": the actor leads.
- **Who** (`actorOf`, `data-actor` on the row) is one of four: `User`,
  `Agent` (Freedom Agent), `Browser` (the browser on its own: a notice it
  raised, an idle lock) or the dApp by name. An entry's `by` says it (`user`,
  `host`, `dapp`); an entry without one takes the likely actor of its event:
  a notice raised or a lock is the browser's, a relinquished capability the
  dApp's own (`Field Notes: gave up files:read`), everything else the user's.
- **Type** (`typeOf`, `data-type` on the row, the word in `.dlog-type`) is
  what kind of thing happened, never who did it:
  - `session`: the identity unlocked or locked.
  - `settings`: every change entry that is not a `files` one (a dApp added,
    removed, paused, resumed, re-added; a capability granted, revoked,
    relinquished, paused, resumed; Auto-approve; a request declined; a notice
    raised and its answers; an allowance or the total storage; the developer
    setting; a wallet disconnected; a provider control; the per-dApp Agent
    control; the log cleared), and **Freedom Agent's two switches**. Those are
    still stored as `agent` entries (`event: 'switch'`) and exported so; the
    drawing files them as the user's settings:
    `User: turned "Agent can read shared files" on`.
  - `files`: what the user does to stored data from the browser's pages
    (`FILES_EVENTS`): files added, deleted, re-marked, published, copied; a
    Safe value copied or deleted, a Safe emptied; data exported (a dApp's, a
    Safe's, files, the log); development data wiped.
  - `dapp`: a visit, `▸ Field Notes: 21 calls, 14:02 to now`. On a details
    page, where every row is that dApp's, the word "visit" stands for the
    name: `▸ visit: 3 calls, today, 14:02 to now`.
  - `agent`: what Freedom Agent itself did, by its entries:
    `▸ Agent: read 3 shared files` (reads, adds and listings are counted
    apart), or `▸ Agent: held the Field Notes tab, 2 prompts answered`.
- **Colours.** The type word and the actor take the type's colour:
  `session` grey, `settings` the beige `change` had (`--dapp-log-settings`,
  the token `--dapp-log-change` renamed, in `variables.css` and
  `pages/styles/theme.css`), `files` the Files provider's
  (`--dapp-provider-files`), `dapp` `--dapp-connected`, `agent`
  `--dapp-log-agent`.
- **A dApp in a line** is its name with its key as the title. A `dev:` dApp's
  name is followed by `(DEV)` as text in `--dapp-state-yellow` (`.dlog-dev`):
  there is no DEV chip in a log line. One that is no longer added is followed
  by a muted `(removed)`, except on the row that says it was removed.
- **Columns.** `.dlog-row-head` is `5ch 9ch 1fr` (it was `5ch 7ch 1fr`): the
  type column holds "settings" and the message starts two characters further
  right, in both sheets (`styles/dapps.css`, `pages/styles/dapps-pages.css`).
  A visit's opened lines are indented to match (`.dlog-detail`, 15ch).
- **Opened lines** of a visit or an Agent group are as they were (method,
  target, size, outcome), except that a call answered by Auto-approve reads
  "auto-approved" where it read "always allow". The stored `via` is still
  `always-allow`.
- **Who locked.** The vault tells its lock listeners why
  (`lockVault(reason)`: `idle` from the auto-lock timer, `user` otherwise),
  `identity-keys.js` passes it on with its change, and the session entry
  keeps it: `by: 'host', reason: 'idle'` or `by: 'user'`; an unlock is
  `by: 'user'`. They read `Browser: locked your identity (idle)`,
  `User: locked your identity`, `User: unlocked your identity`. An older
  entry without `by` reads `Browser: locked your identity`, and is not said
  to be idle.
- **The log page is one window.** `#log-sessions` is one terminal box
  (`.dp-term.dp-logwin`) that holds every session, oldest at the top. The
  page is as tall as the window (`.dp-main.dp-log`: a column of `100vh`, at
  least 560 px), the box takes what is left under the toolbar down to the
  bottom padding and scrolls inside itself, so the page does not scroll for
  the log. It opens at its bottom and stays there as lines arrive and as the
  window changes height, unless the user has scrolled up.
  - The latest session is open under its `── new session <date time>` line.
    Each earlier one is one line, `▸ session  27 Nov 2026 09:12 – 11:40`
    (`sessionElement`'s `collapsed`; `fmtSessionSpan`: the end's date too
    when it differs), which opens to its rows in place and closes again; its
    rows are drawn when it is first opened. `activity.sessions()` gives an
    earlier session that was cut short the time of the last thing it holds
    as its `end`; the stored session and the export still have `null`.
  - Under a search or a filter, each session with a matching line is open
    with those lines only and the others are left out. Clearing it returns
    to the default: the latest open, the rest a line each, at the bottom.
  - **Search** has no button: the field filters as it is typed. **Type** is
    All, Session, Settings, Files, dApp, Agent, each with its dot;
    **Provider** is as it was. "← All dApps", the title, "Kept 90 days",
    **Export** and **Clear all** are as they were.
- **Where this differs from the specification:** SPEC §6.12 has four types
  and files a switch of Freedom Agent's with the Agent's entries; the log
  shows five, splits the changes into `settings` and `files`, and shows the
  switches as the user's settings. §6.12 gives `by` to change entries only:
  session entries carry it too, with `reason`. §10.2 colours rows by three
  types and gives the Agent's blue to its switches. §10.8's DEV tag is the
  text "(DEV)" in a log line. §10.9 lists the sessions newest first, each
  under its New session line: they run oldest first in one box, and an
  earlier one is a single line until it is opened.

### Later the same day: the agreed line layout

The owner agreed a different layout for the line; it replaces **The line**,
**Who**, **Type**, **Colours**, **Columns** and the wording of **Who
locked** above, and the Type and Provider dropdowns of the log page. The
store's types, the three places and the one shared drawing are as they were.

```
▸ session  27 Nov 2026 09:12 – 11:40
── new session  1 Dec 2026 13:58 ──
13:58  User      Session: Identity unlocked
13:59  Browser   Settings: Update waiting for Ledger Lite, v1.2.0 → v1.3.0
14:01  User      Settings: Approved the Ledger Lite update, v1.2.0 → v1.3.0
14:02  User      ▸ Field Notes: 21 calls, 14:02 to now
14:05  User      Settings: Added Prompt lab (DEV) with safe:store, files:own
14:12  User      Settings: "Agent can read shared files" turned on
14:14  Agent     ▸ Files: Read 3 shared files
14:20  User      Safe: Value copied from Field Notes' safe (41 B)
14:25  User      Files: Published s.json to Swarm
14:31  Browser   Session: Identity locked (15 min idle)
15:10  Agent     ▸ Field Notes: 4 calls, 15:10 to 15:12
```

- **Two columns.** The first is the time and the actor, both in the muted
  ink (`.dlog-time`, `.dlog-actor`); the second (`.dlog-what`) is a coloured
  label (`.dlog-label`), a colon, and the action in the text ink
  (`.dlog-text`). There is no type column and no `.dlog-type` or `.dlog-who`.
  `.dlog-row-head` is `5ch 8ch 1fr` with a `2ch` gap in both sheets: the
  actor starts 7 characters from the time's start and every label 17, as the
  lines above are spaced. Opened lines are indented under the second column
  (`.dlog-detail`, 16ch and its rule).
- **The actor** (`actorOf`, `actorWord`, `data-actor`) is `User`, `Agent` or
  `Browser`, never a dApp. An entry's `by` says it (`user`, `host`); one
  without takes the likely actor of its event, as before.
- **The label** (`typeOf`, `data-type`, which the Type filter reads) says
  what kind of thing the line is:
  - `Session` (grey): the identity unlocked or locked.
  - `Settings` (beige, `--dapp-log-settings`): every change entry that is
    not one below, and Freedom Agent's two switches.
  - `Files` (`--dapp-provider-files`): files added, deleted, re-marked,
    published, copied; data exported (a dApp's, files, the log);
    development data wiped; and what Freedom Agent itself did with shared
    files, by `Agent`. There is no `agent` label.
  - `Safe` (`--dapp-provider-safe`): everything done to a Safe from the
    browser's pages (`isSafeEvent`): a value copied or deleted, a Safe
    emptied or exported, and the previous-build and previous-identity ones.
  - **The dApp's name** (purple, `--dapp-connected`; `data-type="dapp"`) on
    a dApp's own row: a visit, a capability it gave up
    (`Field Notes: Gave up files:read`), and the tab of its that the Agent
    held (`Agent  ▸ Field Notes: Held the tab, 2 prompts answered`). On a
    details page, where every row is that dApp's, the label is the word
    `Visit` in the same colour: `▸ Visit: 3 calls, today, 14:02 to now`.
- **Only these are coloured:** the label, `(DEV)` after a dev dApp's name
  (yellow, as before) and `refused` / `failed` in an opened line (red, as
  before). `(removed)` and a visit's times stay muted; the colon, the `▸`
  marker and a dApp named in an action are in the text ink.
- **The action starts with a capital** and is worded as the lines above:
  "Paused Swarm Radio", "Auto-approve turned on for swarm:publish in Field
  Notes", "Total dApp storage set 8 GB → 32 GB", "Storage allowance set
  1 GB → 2 GB for Field Notes", "Development realm turned on", "Freedom
  Agent control turned off for Field Notes". An event of a later build that
  the drawing does not know is shown by its id, as it is.
- **A Safe is named by its dApp in the possessive:** "Value copied from
  Field Notes' safe (41 B)", "Value deleted from Field Notes' safe", "Field
  Notes' safe emptied", "Field Notes' safe exported", "Field Notes'
  previous-build safe deleted", "Field Notes' previous-identity safe
  deleted", "Field Notes' previous-build safe exported". `'s` after a name
  that does not end in s, a bare `'` after one that does (`possessive`).
  `(DEV)` and `(removed)` go after the word "safe": "Value copied from
  Prompt lab's safe (DEV) (41 B)".
- **Who was using a dApp.** A visit's actor is the one who was using the
  dApp: `User`, or `Agent` when the visit ran on a tab Freedom Agent held.
  Main decides it (`visitBy` in `activity-log.js`) and sends it with the
  row (`by` on a visit, in the session views and in a details page's
  list): the Agent's when any call of the visit was answered under custody
  (`via: 'custody'`); with no such call, when the Agent held the tab as the
  visit opened and no call of it was answered anywhere else. For that last
  case a visit opened on a held tab is stored with `agent: true` (and
  exported so); a visit stored before the field is the user's unless it has
  a custody call. A capability a dApp gave up takes the actor of the visit
  it happened in: the entry is still stored `by: 'dapp'`, now with `visit`,
  the id of that visit, and main sends `visitBy` with the row; an entry
  without one is the user's.
- **Idle lock.** An idle lock is stored with the idle limit that ran out
  (`idleMs` on the session entry, beside `by: 'host', reason: 'idle'`): the
  vault passes its auto-lock timeout to its lock listeners,
  `identity-keys.js` passes it on, and the line reads "Identity locked
  (15 min idle)", in hours when it is whole hours ("1 h idle"). An entry
  stored without it reads "Identity locked (idle)". The others read
  "Identity locked" and "Identity unlocked".
- **The log page's filters.** **Type** is All, Session, Settings, Files,
  Safe, dApp, each with its label's dot, and filters on the label: dApp is
  every row a dApp's name labels. There is no Agent choice: the Agent's
  rows are under Files, and the tab it held under dApp. **Who** (All, User,
  Agent, Browser) filters on the actor column and stands where **Provider**
  stood; the Provider filter is gone, with its code (`rowMatches` no longer
  reads `provider`, and an opened visit shows all its calls). The two work
  together and with the search, which also reads the actor's word. The
  Export never used a filter: it writes the whole store.
- **The box** of the log page is a fixed 560 px tall since `de490fcc`,
  whatever the window's height (it was as tall as the window above).
- **Where this differs from the specification,** beyond what is listed
  above: §6.12 has no `idleMs` on a session entry, no `agent` on a visit and
  no `visit` on a change entry; §10.2 has no actor column and no Safe
  label; §10.9 offers filters by dApp, by type and by provider, where the
  page has Type (by label), Who and the search.

## After the spec's S23 (2026-12-03): prompt wording from the registry

The specification now words every prompt for a call (SPEC §10.10, each
provider document's Prompts tables) and lists the strings in its
`registry.json`. The fork's copy is the specification's again, and nothing
that draws a prompt keeps words of its own.

- **`registry.json`** is copied whole. `mandatoryDisclosure` is `info`;
  `sheetNote` is gone; eligible capabilities carry `autoApproveInfo`; new
  `promptStrings`, `custodySettings` and `prompts` (28 entries).
- **`capability-registry.js`** reads them: `infoOf`, `autoApproveInfoOf`,
  `promptStrings`, `custodySettings` and `promptWords(kind, method, …)`,
  which finds a call's entry. A publish has two entries and takes the
  shortest whose rows hold every fact the call has (with a Name: *Publish a
  file*; without: *Publish data*). A Radicle signed write with no entry of
  its own takes the entry of `radicle:signing` that names no method. The
  registry writes a plain apostrophe; this module draws it typographically,
  so every string reaches the screen with `’`.
- **Main sends the words with the prompt.** Every prompt model carries
  `strings` (Provider, Action, Auto-approve, Reject, Allow, the agent line,
  the two cut captions). A per-call prompt's `title`, `wants`, `action`,
  `info`, the rows it draws and their order, and its content block's label
  are the entry's (`perCallView`); the chrome (`dapps-percall.js`) only works
  the values out of the call's parameters, each under its row's label, and a
  fact the entry has no row for is not drawn. A custody prompt has its
  entry as `write.words` (the safe read: `words`), the storage prompt as
  `words`. The Auto-approve (i) is `autoApproveInfo` on the model. Which
  custody prompt offers Auto-approve is the entry's `autoApprove`
  (`AGENT_AUTO_OF` is gone). The details page's three Agent settings are
  worded from `agentSettings` on its model.
- **The pane** (`dapps-ui.js`) has no `FILE_WRITES`, `SAFE_WRITES` or
  `AUTO_APPROVE_ALLOWS`. `CUSTODY_ROWS` says how each row's value is worked
  out, by label. `richText` draws `` `code` `` and `**bold**`; `fillWords`
  fills `{braces}`.
- **Replaces** (new): the Agent's *Write a file* and *Copy a file* prompts
  show "Existing file (1.2 MB)" after File when the dApp already has a file
  under that name. A write that asks to fail on an existing file
  (`ifNoneMatch: "*"`) replaces none and has no such row.
- **Visibility on a write or a copy** is the mark the file will carry
  (providers/files.md §9.7), so the row is always there: the mark the call
  names, else the mark of the file it replaces (for a copy of an own file,
  the source's), else `shared`. It was drawn only when the call named one.
- **A signed write with no entry of its own** (*Confirm write*) has no (i):
  it showed the permission's line.
- **Wording that changed on screen**: the (i) lines of `files:own`,
  `files:read`, `swarm:publish`, `swarm:feeds` and `radicle:signing`;
  *Create a Feed* says it spends postage; the safe read's (i); the unseed
  prompt's title, **Confirm unseeding**, and "…so unseeding it always asks."
- **Tests**: `capability-registry.test.js`; `dapps-percall.test.js` holds
  every fact to a row of its method's registry entry, so a label the
  specification renames fails there and not on screen.

## After the spec's S21 and S22 (2026-12-03): provider icons and the release note

**S21, provider icons (SPEC §12.2).** Swarm and Radicle are marked with the
specification's own files, copied unchanged to
`src/renderer/assets/dapps/providers/icons/` (the registry's
`providers.<id>.icon` path under `assets/dapps/`). The pane's `providerTag`
(`lib/dapps-sheet.js`) and the pages' `icon()` (`pages/scripts/dapps-page-kit.js`)
draw them as `<img>` of the file, so nothing of them is redrawn and no theme or
state colour reaches them; the fork's own stroke drawings for the two are gone.
That covers every place the two were drawn: a permission row and a prompt's
Provider row in the pane; a provider tile's header and a permission row on the
details page; the Location column, the Location filter and **Publish to Swarm**
in a row's menu on `freedom://files` (whose CSP now allows `img-src 'self'`).
Both fill their box edge to edge, so they are drawn a little smaller than the
stroke icons beside them: 10 px high in a tag, and Swarm's 12 px in a menu and
13 px in the Location column, Radicle's 10 px everywhere. The tags' text
colours (`--dapp-provider-swarm`, `--dapp-provider-radicle`) are the icons' own
hues, muted. Safe and Files have no icon in the
specification and keep the fork's.

**S22, the release note (SPEC §4.2, §5.3, §5.7, §6.12, §10.4).**

- `manifest-validator.js` accepts `releaseNote: { text, url? }`: `text` 1 to
  500 characters, `url` like `homepage` and at most 256, any other key an
  error (so the build is the invalid-manifest notice).
- `core.js` `pendingModel` carries `releaseNote` only when it is new (its
  `text` differs from the text in the recorded, last approved manifest), with
  the heading main chose: "From the author" on an update notice; on the
  signing-key warning "From the new signer", or "From the new build" when the
  new build is unsigned, with the caution "Freedom cannot confirm this is the
  same author.". A missing or invalid build has none. A change to the note
  alone raises the ordinary notice with no rows to tick.
- The pane (`releaseNote` in `lib/dapps-sheet.js`) draws the heading, the
  text as one text node (`white-space: pre-wrap`, italics, behind the
  description's bar), the address in full as a button that opens a tab on a
  click, and the caution upright after them. On the update notice the block
  is after the facts table and before the requested rows; on the warning it
  is after the red box and the facts. A note of more than six lines or 280
  characters is cut behind **Show more**. (All of this changed on
  2026-12-04: see below.)
- On OK the `update-approved` change keeps `releaseNote` when the notice
  showed one; the log line ends "… . From the author: “…” (address)".
  Re-add after a key change logs no note.
- The details page's About tile shows the approved build's note as
  **Release note**, last, with its address in full.
- No method returns it: `dapp_getManifest` is unchanged.
- The guide's version 2.0.0, its build under another key and its unsigned
  build carry a note; version 1.1.0 has none.

**Changed on 2026-12-04, at the user's word** (not on the details page or in
the log):

- The signing-key warning shows no release note (FEEDBACK row 162):
  `newReleaseNote` in `core.js` answers only for an ordinary update, so
  `pendingModel.releaseNote` is null on a key change, whether the new build
  is signed by another key, by none, or signed where there was no key. The
  headings "From the new signer" and "From the new build" and the caution
  "Freedom cannot confirm this is the same author." are gone. An unsigned
  dApp's ordinary update still shows its note.
- On the update notice the note is no longer a block of its own under the
  heading "From the author". It is the last row of the facts table,
  **Release notes**, one tall row: the label on a line of its own, the
  author's words under it behind the bar, and at the bottom of the row a
  link in the host's words, "More from the author", with the new-tab arrow,
  in place of the address in full. The link's tooltip is the address.
- The note is shown whole: the cut behind **Show more** is gone (a note is
  500 characters at most, about fourteen lines of prose in the pane). A note
  of more than fourteen lines, which line breaks can make, scrolls inside
  its own block (`max-height` on `.dapps-release-text`), so it cannot push
  the rows under it out of sight. The scroll was the fork's own guard; the
  user kept it.
- `pendingModel` sends the link's words as `releaseNote.more` (it sent
  `heading`); `kvTable` draws a row with `block` in place of `value` as a
  tall row; the row is `dapp-notice-release-note`.
- The row's layout differs from SPEC §5.3 (a heading; the address in full)
  and is to be handed back once the look is settled.

**Changed for the spec's S25 (P104), 2026-12-04:**

- The label is **Release notes**, without a colon.
- **Author URLs** (SPEC §4.2). `author-urls.js` says which of a manifest's
  addresses Freedom opens: `https`, `bzz`, `ipfs`, `ipns`, `web3`, `rad`,
  and `http` for a `dev:` dApp. The rule is main's. `dapps:get` answers
  `opens` (`homepage`, `source`, `author`, `releaseNote`, each true or
  false) and the details page draws a link only where it is true; another
  address is the same text with the address as its tooltip, and opens
  nothing. On the update notice a note whose address is not opened is sent
  as its text alone (`pendingModel.releaseNote` has no `url` and no `more`),
  so no link is drawn and the address is not written out. The Session log
  writes a note's address as text, as before.
- A release note of nothing but white space makes the manifest invalid:
  `releaseNote.text: must not be blank`.
- A limit in characters counts Unicode code points (`chars` in
  `manifest-validator.js`), for every string the validator bounds.
- `registry.json` is the spec's again. `promptWords` picks between two
  entries of one method by `whenParam` (SPEC §12.6): the chrome names the
  parameters a call gave (`view.given` from `describePerCall`, an empty one
  not counting), and main takes the entry whose every name holds. The
  fewest-rows rule is gone. A method with no entry takes its capability's
  entry marked `fallback`. A standing note's id is the registry's `noteId`.

## After the spec's S26 (2026-12-04): folders and node entries on freedom://files

`freedom://files` is the spec's §10.5 as P105 has it (providers/files.md
§9.3, providers/swarm.md §9.4, providers/radicle.md §9.3): folders, and in
them the files of the pool and what the user's two nodes hold now.

- **Folders.** Shared (every shared file), one for each node provider
  (Swarm, Radicle), then one for each dApp that holds a private file, by
  name. A dApp's folder ends with its previous build's folder,
  "<dApp> (previous build)", for files a signing-key change set aside; the
  separate list beneath the table is gone, and so is the note about files of
  a previous identity (the user's ruling: they are no longer shown here).
  Every folder is closed when the page opens. A search or a choice in the
  Filter puts one flat list in place of the folders; a heading sorts inside
  each folder. The page changes no file's mark: the Mark items are gone.
- **Node entries.** `src/main/dapps/node-entries.js` asks the nodes when the
  page asks (`dapps:files-nodes`: when it opens, when it regains focus, and
  once more when Files gains a verified Swarm record the last answer did not
  have, so a publish made from the page shows without a change of focus),
  never on a timer, and keeps nothing of the answer. Swarm: the node's pins
  that are a file or a folder of files. A pin the publish history knows is
  told by the history's type, named and dated by its first publish, and its
  author is who published it (a dApp's key, `freedom://publish` the user,
  `freedom://agent` the Agent); later publishers are the tooltip's "Also:"
  line. A pin the history does not know is read once as a manifest (one
  file, a folder, or neither: not listed) and is the user's, "Added outside
  Freedom"; a root that did not read is tried again after five minutes. The
  read walks the manifest only as far as its second file (a folder of
  thousands costs a handful of chunks) and is ended after three seconds;
  one that was ended is asked again at the next look. A single file keeps
  its path in the manifest: it is read by that path, since a manifest of
  one file need not serve it at its root.
  Chunks, single-owner chunks and feed updates are not listed. Radicle:
  every repository the node seeds, by its name where the node has one, else
  its RID (the user's ruling; the spec says the RID); its author is the dApp
  whose seed record names it, else the user; a site with a seed record that
  was never added reads "(not added)", as its pins do.
- **Authors.** `User`, `Agent`, or the word `dApp` with the dApp's icon as a
  link to its details page. A removed dApp keeps the word with a grey bin
  and "<name> (removed)": `dapps-store.js` keeps `{ name, removedAt }` under
  `removed` when an added dApp is removed, until it is added again. A site
  that published and was never added reads `dApp` with a grey question mark
  and "<address> (not added)" (the user's ruling). The publish history is
  the only record of who published: cleared, Freedom's own pins read as the
  user's, added outside Freedom. `dapps:files-list` names every removed dApp
  in `gone`, not only the authors of files, and the page puts that answer
  over the nodes' older one (`goneOf`): a dApp removed or added again while
  the page is open is named right at once, with no further question to a node.
- **Location** shows the node that holds an entry now. A file in Files has
  the Swarm icon while the node pins the reference of its verified record
  (a dApp-reported record ties nothing); while the node does not run the
  icon stays, dimmed, with "Swarm node is not running". A node that does not
  run, or whose provider is switched off, has its folder with that one line.
- **Menus.** Shared file: Publish to Swarm (only while the Swarm node runs
  and does not already hold the file), Copy, Delete. A dApp's private file:
  Copy to Shared, Copy, Delete. A previous build's file: Copy to Shared,
  Export, Delete. A Swarm entry: Open, Copy to Shared (one file, not yet in
  Shared), Copy (its `bzz://` address), Delete (unpin). A repository: Open,
  Copy (its id), Delete (unseed, every seed record of it). Nothing of the
  development realm is copied to Shared.
- **Copy to Shared** (`dapps:files-copy-to-shared`) adds a copy as the user's
  shared file, as Add does; a taken name gains a number. A dApp's private
  file needs the identity unlocked ("Copy a file to Shared"). A Swarm
  entry's one file is read from the user's node as a stream that stops at
  the first byte past the per-file cap and is given up after a minute; an
  encrypted publish is read by its whole reference, key included. The copy
  is named as the row is, made a valid file name (`toValidFileName`: the
  last part of a path, without what a name may not hold); a row that shows
  only its reference takes the node's name for the file. It carries a
  verified Swarm record, so it is tied to its entry. **Delete** on a node
  entry (`dapps:files-node-delete`) changes the node and nothing else, and
  only for an entry the folder lists: the reference or id is looked up in
  the node's answer first, and the log names the entry as the folder does.
  The log has `file-copied-to-shared` and `node-entry-deleted`.
- **Where the code is.** `pages/scripts/files-view.js` is the page's model
  (rows, folders, the flat list, authors, sorting, each row's menu), pure and
  unit-tested (`src/renderer/lib/files-view.test.js`) as `dapp-log-view.js`
  is for the log; `files.js` draws it. A row's floating menu now stays open
  through a scroll that does not move its row (`dapps-page-kit.js`).
  `dapps:files-purge-previous` is gone, and `purgePreviousIdentity()` with it.
- **Tests.** `test-e2e/dapps-helpers.js` has `standInNodes` (both nodes stood
  in for in the main process: what each pins or seeds, and what was asked of
  it), `nodesAsked`, `lookAgain` and `openFolders`; no test and no gallery
  state asks the user's nodes for anything. The gallery's `files/*` states
  are the folders closed and open, each kind of menu, Copy to Shared, the
  nodes not running and a previous build's folder; `files/list`,
  `files/menu-dapp-file`, `files/menu-user-file`, `files/menu-agent-file`,
  `files/menu-folder`, `files/previous-build` and `files/previous-identity`
  are gone.

## After the spec's S27 (2026-12-05): no name a link, no private file staged

P106 took rounds 22 and 23 as built, with two changes.

- **No name in the table is a link.** A repository's name is plain text as
  every other name is (`nameNode` in `files.js`; `files-repo-open` and
  `.dp-namelink` are gone). A repository is opened from its menu's **Open**,
  as a Swarm entry is; its `rad:` id stays the row's tooltip.
- **A private file is never staged.** `dapps:files-stage-publish` answers
  `{ ok: false, refused: 'private' }` for a file whose mark is `private`,
  whatever asks, before its bytes are read and after the two refusals that
  come first (a private window, the export's gate). The page offers
  **Publish to Swarm** in Shared only, so its alert for that answer ("A
  private file is not published to Swarm.") shows only were the call made
  some other way. A shared file of a `dev:` dApp is staged as before.

## After the spec's S28 (2026-12-05): the surfaces pass

P108 and P109 made `surfaces/` part of the specification: what is on every
dApps surface, and `surfaces/strings.json` as the source of every string.
The fork follows it.

- **One form of time.** "2 Nov 2026 09:30" everywhere, tooltips too, written
  out with no locale (`fmtDateTime` in `dapp-log-view.js`, `fmtTime` in
  `dapps-page-kit.js`). A log line's time is the clock alone; a line of
  another day than its session's reads "2 Nov, 09:33" (`fmtLineTime`), and
  its first column is wider (`data-day="other"`).
- **"Activity log"** names the pane's section, the launcher button, the
  export's save box and the end of the Agent switch's note. The store is
  still the session log.
- **A Safe value's delete asks first**: "Delete {key}? This cannot be
  undone."
- **A visit is split where Freedom Agent's hold of the tab begins or ends**
  (`splitVisitOnHold` in `core.js`, told by `onCustodyChanged` of
  `agent-tab-custody.js`), so a visit is the user's or the Agent's and never
  both.
- **Update failed and Signing key changed show the dApp as added**: the
  icon, name and version of the build last approved (`pendingModel`). The
  update notice shows the new build.
- **Error reading this dApp** has the helper "Review the update that
  failed." and **Review**, which opens Update failed. Identity needed and
  Locked have neither helper nor action: the pane's screens stand in place
  of the banner there.
- **History** opens `freedom://dapps/log/<the dApp's name>`, and the log
  puts the name in its search once (`logSearchFromRoute` in `dapps.js`).
- **Removal after the signing-key warning** writes its own line: any removal
  while the warning is unanswered (`removeDappWithAnswers`).
- **The Agent's two Auto-approve boxes say "off"** before the line of what
  takes `files:own` away, and before a signing-key change's
  (`autoApproveGoesWith`).
- **Re-add…**: a refusal after an unlock draws the warning again with its
  box; a dismissed unlock closes the warning unanswered, with no box.
- The Safe tile keeps **Previous build** and **From a previous identity**
  through a lock. A repository's `rad:` id is the name's tooltip, not the
  row's. A dApp's folder never reads "Empty". The pool's cap has an
  accessible name. The validator names the path of a bad `why`. The
  fetcher's oversized line is the validator's ("manifest: larger than
  {bytes} bytes"). The per-call prompt of `swarm_updateFeed` shows the
  feed's name, and its id where the call gives none.
- **The gallery compares its catalogue with the specification's**
  (`compareWithSpec` in `build.js`; `DAPPSPEC_DIR`, or the folder beside this
  one): each difference is a `NOTE` of the run and fails nothing.

## After the spec's S29 (2026-12-05): an unseed of another's seed, a previous build's delete

- **`radicle_unseed` always asks, with no Auto-approve row, when the calling
  dApp has no seed record of the repository**: the user seeded it by hand, or
  another dApp did. The rule reads the dApp's own list (`notSeededBy` in
  `core.js`; `seedOwner(rid, asker)` in `radicle-permissions.js` answers with
  the asker's own key where it has a record). The (i) line's second sentence
  is "This dApp did not seed this repository, so unseeding it always asks."
  (the registry's `infoWhenSeededByHand`, which keeps its name). The host's
  own unseed screen for a site without a record says "(this site did not seed
  it)".
- **A second dApp's seed is not recorded.** `handleSeed` in
  `radicle-provider-ipc.js` writes a record only when no dApp has one and the
  node did not seed the repository already, so a repository has at most one
  record: its first seeder's. A dApp that seeds a repository already seeded
  is asked at every unseed of it.
- **Delete on a previous build's file on `freedom://files` is logged as
  one**: "Deleted 1 file from {dapp} (previous build)" (`files-deleted` with
  `detail.from: 'previous-build'`). A delete of both kinds writes two lines.
  Folding compares `detail.from` too (`recordChange` in `activity-log.js`),
  so the line folds with its own kind alone.
- The gallery's catalogue has `log.line.files-deleted.previous-build` and
  `log.row.time.other-day`; the state `log/previous-build-delete` is new.
- **After the spec's S30:** a repository's row on `freedom://files` names
  no others. `radicle_seed` writes one record a repository, so "Also:
  {names}" in the Author tooltip is a Swarm entry's alone, and where a
  file edited by hand holds a second record the first is the author.

### Whose a seed record can be, and how long it lasts (2026-12-05)

The user's ruling on FEEDBACK row 207, and the fix of row 208.

- **Every connected site's seed is recorded**, a dApp's or a site's that
  connected through `window.radicle` and was never added, with a manifest or
  without: `handleSeed` in `radicle-provider-ipc.js` writes the record when
  the approved seed starts the seeding (no record of the repository yet, and
  the node did not seed it before). The host's own unseed screen says "(this
  site did not seed it)" only of a site that did not.
- **`freedom://files` reads a repository's author from the record, whoever's
  key it is** (`seedOwnerOf` in `core.js`). A never-added site's repository
  reads **dApp** with the grey question mark and "{address} (not added)", as
  its Swarm entries do.
- **A seed record outlives the connection** (providers/radicle.md §8). A
  revoke of the last Radicle row, a site's disconnect and `radicle_disconnect`
  leave `{ origin, seeds }` under the key in `radicle-permissions.json`: an
  entry with no `connectedAt`, which is no connection (`connectionOf` in
  `radicle-permissions.js`) and is read by the seed-record functions alone.
  A new connection has the records again; an unseed by anyone removes the
  record, and the entry with its last one. Removing a dApp still removes its
  records.
- **Unseed on a details page needs no connection of the dApp's**: it is the
  user's own act (`userDriven` in `executeRadicleMethod`), so it works after
  the row was revoked. The Radicle tile is drawn for a dApp that has records
  and no Radicle row.
- The gallery's Files world has a repository the never-added site asked to
  seed (`seed-catalogue`). A page taller than its window is photographed
  with the scrollbar's thumb hidden where the system draws scrollbars over
  the page (`pageShot` in `capture.js`).

### A dApp's folder names its dApp (the user's call, 2026-12-10)

Not yet in the specification (surfaces/files.md §3.3 gives a dApp's folder
the dApp in Author; FEEDBACK round 28 asks for the change).

- A folder's row has no Author at all. A dApp's folder and its previous
  build's folder had the dApp's icon and "dApp" there; their names already
  say whose they are.
- Instead the name of either is the link to the dApp's details page
  (`folderName` in `files.js`, `data-test="files-folder-link"`): on hover
  and on keyboard focus the name turns the accent, is underlined, and the
  Author link's arrow shows after it. Its tooltip and accessible name are
  the Author link's (the dApp's name, "(DEV)" after a `dev:` dApp's). A
  click opens the page in a new tab and leaves the folder open or closed
  as it was.
- The folder of a dApp the user removed, or of a site never added, keeps a
  plain name whose tooltip says which ("… (removed)", "… (not added)").

### The update notice's previous build (the user's call, 2026-12-10)

The (i) behind an update notice's **Build** row reads "Prev. build:
`{reference}`" (`notice.build.was`), where it read "Was `{reference}`"
(`buildRow` in `dapps-ui.js`). FEEDBACK round 29 hands the wording back.

## After the spec's S32 (2026-12-10): the log's own lines, an add names its file

- **Added, re-added and removed are the dApp's own lines.** `typeOf` in
  `dapp-log-view.js` returns `dapp` for `dapp-added`, `dapp-readded` and
  `dapp-removed` (`OWN_EVENTS`), so the dApp's name, with "(DEV)" and
  "(removed)" as on a visit, is the label in the connected colour, and the
  Type filter's dApp keeps them where Settings did. `changeAction` drops the
  name from their words: "Field Notes: Added with safe:store", "Weather Log:
  Removed; its shared files were kept". Who stays User. The details page's
  box is unchanged (visits only).
- **An add names its file.** `dapps:files-add` in `core.js` logs
  `detail.name`, the first file the pick added (never one the alert
  refused), beside `files` and `bytes`, and no longer `fold`s: each pick is
  its own line, "Added {file}" or "Added {file} and {count} more". An entry
  an earlier log kept with no `detail.name` reads as before ("Added 2
  files", "Added files (×3)"). The export carries `detail` as it is.
- **A file's name in a line is cut.** `fileWords`/`cutFile`: in the add,
  Copy, Copy to Shared, Publish and the kept Marked line, a name longer than
  32 characters (counted as `String.length`, as the details page's
  `shorten` counts an address) shows its first 31 and "…", in a
  `.dlog-file` span whose tooltip is the whole name. The search reads the
  whole name. A visit's entries keep names whole.
- The gallery's log world now adds three files in one pick, the first
  `allotment-rota-for-the-spring-season.txt` (40 characters), so its line
  shows the cut and "and 2 more" at once.

## After the spec's S34 (2026-12-10): one commit of the specification

- **The pin.** `dappspec.ref` at the root holds the specification's full
  commit hash and its `draft-<date>` tag (now `95c9157…`,
  `draft-2026-12-10`). It changes in the same commit that follows a change of
  the specification. `test-dapps/_tools/dappspec.js` reads it (`readPin`) and
  reads the specification at it (`specAtPin`: `git -C <dir> show
  <pin>:<path>`, `<dir>` being `DAPPSPEC_DIR` or `../FreedomBrowserDappSpec`),
  so what is checked out there, edited or not, does not matter. No checkout
  is a note (or a skipped test); a checkout without the pinned commit is an
  error.
- **The gallery** compares its catalogue with `surfaces/strings.json` at the
  pin, and writes the pin into `index.json` (`specification`) and its README.
- **What is copied, and how it is checked** (`dappspec.test.js`):
  `src/main/dapps/registry.json` and the two provider icons under
  `src/renderer/assets/dapps/providers/icons/` equal the specification's at
  the pin (the icon check moved here from `capability-registry.test.js`, where
  it read the working tree). `test-dapps/files`, `radicle`, `safe` and
  `swarm` began as copies of `examples/` at `0a24a23` (2026-11-25) and were
  extended here; the specification's five later changes to them were merged
  in on this pass (the Auto-approve wording in `radicle/app.js`, an identical
  `safe.set` raising its event in `safe/app.js`, the Files manifest's release
  note, and four manual checks in the pages; the pages keep this build's
  wording where both sides rewrote a check). `_tools/examples-copied.json`
  names the copy commit, the commit merged up to (`syncedAt`) and the files
  that are this repository's own (`extended`); the test checks that every
  other file of those folders is the specification's at the pin, and that the
  specification has not changed an extended file since `syncedAt`.
- Not copied: the manifest validator mirrors
  `schemas/freedom-manifest-2.schema.json` by hand; the gallery's
  `strings.js` and `controls.js` are this side's and compared with the
  catalogue.

## After the spec's S35 (2026-12-10): the fixtures are the examples

- **The pin** moved to `6f0a4c1` (`draft-2026-12-10.2`), where the
  specification took back this branch's four fixtures. `radicle/app.js`,
  `radicle/index.html`, `safe/index.html` and the `files` and `swarm` pages
  and scripts are taken from it as they are: `extended` in
  `examples-copied.json` is empty.
- **The seeder left the copied pages.** The **Seed sample files** button of
  `files` and `swarm`, with their plans unchanged, is
  `test-dapps/_common/seed-button.js`; `serve.js` adds it and
  `/_common/seed.js` before `</body>` of those two pages as it serves them
  (`SEEDED`, `withSeedButton`). `core`'s button stays in its own page.
- **The validator is tied to the schema**: `dappspec.test.js` runs
  `validateManifest` (no scheme, as the schema has none) on every case of
  `schemas/manifest-cases.json` at the pin: the 9 under `accept` valid, the
  29 under `reject` refused. It agrees on all of them.
- `core/` and `ipfs/`'s `harness.js`, `style.css` and `icon.png` are checked
  against `examples/files/` at the pin (`shared` in `examples-copied.json`).

## The surface gallery (the spec's S24, 2026-12-04)

`npm run dapps:gallery` (scripts/dapps-gallery.js) captures every state of the
dApps surfaces into `docs/dapps-gallery/`. The folder is not committed: the
published copy is `mocks/` in the specification repository
(https://github.com/0x-noad/FreedomBrowserDappSpec), and the specification
describes the surfaces from it. Its README says what each file is. The tool
is `test-dapps/_tools/gallery/`:

- `fixtures.js` launches Freedom under the Playwright harness with a clock
  that moves only when a state file says so (`clock.js`, from 2026-11-02 09:30
  UTC), a 1200×800 window at device scale 1, no network, and the cast of
  `cast.js`: the same dApps, keys, versions and signing keys on every run,
  served by the content stubs (production dApps) or from port 8790 (`dev:`).
- `states/*.gallery.js` reach the states, one test per group, and call
  `g.capture`, `g.captureSheet` or, for a page (`freedom://dapps`, a dApp's
  details, `freedom://files`, the log), `g.capturePage` for each: a page
  taller than the window is stitched from the window scrolled down it, and a
  `root` captures one part of it. `world.js` holds what several files set up
  (three days of the log, a dApp that holds everything, the stand-ins for the
  system's pickers and clipboard). A capture is the surface's
  screenshot in both themes and its DOM saved as a page with the app's
  stylesheets beside it (`capture.js`); the page is then opened on its own
  and screenshot again, and the run fails when the two differ beyond the
  tolerance of `test-e2e/renderer-screenshots.spec.js`. A sheet taller than
  the window is captured a second time, whole, on a taller window
  (`<state>-whole`).
- `build.js` writes the index from the saved pages alone (each carries its
  entry in a `<meta>`): `index.json` with `unreached.js`, the contact sheet,
  `strings.json` from `strings.js` (the pages' in `strings-pages.js`) and the
  registry, `controls.json` from `controls.js` (the pages' in
  `controls-pages.js`), and the README with whose each stylesheet is (compared with
  `v0.8.8`). It fails when a page shows words that are in neither catalogue
  nor among the gallery's own, when a hand-written string is no longer in the
  file it names, or when a control has no `data-test` or no description. So a
  string or a control added to these surfaces has to be added there too.
- `npm run dapps:gallery -- --index` rebuilds the index alone;
  `-- 30-sheets` or `-- -g "Remove"` runs part of it. A full run takes about
  six minutes and removes the files of states it no longer produces.
- A catalogue entry can be held to places (`in`): a `data-test`, a class
  written with a dot, or both (`dlog-entry.dlog-dim`); `JOINED` names the
  places whose text is several facts joined by a mark, each looked up on its
  own. The Session log's lines are the entries `log.line.*`.
- On a page that is upstream Freedom's with a dApps part in it (the publish
  page, the Swarm permissions list, Freedom Agent's approval card) a state's
  `own` names the parts the catalogues answer for.
- In `60-files` the publish steps run against a node that is stood in for
  (`bee.stamp.getAll`, `bee.file.upload`, the setup state): nothing leaves
  the computer and no postage is bought. `90-other` uses a test vault made
  for the run and a scripted model in place of Freedom Agent's.
- Two runs save the same files. `capture.js` makes it so in four places: a
  session's id (`data-session` in the Session log, and the start of a
  visit's `data-visit` on the details page) ends in six characters
  drawn at random, saved as `000000`; the address bar's closed list of
  suggestions is saved empty; under a sheet the pane's Session log, which is
  not on screen and may or may not have its latest row yet, is saved without
  its rows; and a screenshot that differs from the one on disk in 16 pixels
  or fewer, not counting a difference of a shade or two, is not written
  again, as long as the page saved beside it is unchanged too (a colon
  taken off a label is a dozen pixels, and is a change).

Where a state cannot be reached by a user's steps the state's `reach` says
what was set from the main process: the vault's state, Freedom Agent's hold on
a tab, what a dApp already holds (one file's record of about a gigabyte with
no bytes behind it, so that a write of 64 MB raises the storage prompt against
the 1 GB every dApp starts with), the total storage, the seed records, the
answers about Touch ID. Every prompt is rejected after its capture, with one
exception: in the log's three days the user approves a private file write
while Freedom Agent holds the tab, so that the log has the line. A sheet is
approved only where a later state needs it (a dApp added or removed, an
update approved). Nothing is published.

Captured: the label in the address bar, the pane, the five sheets, the three
kinds of prompt and the unlock prompt (batch 1); the launcher, the details
page, freedom://files with the publish page's staged step, the log page, and
under `other/` the sidebar's tabs, the Swarm permissions list and Freedom
Agent's approval card (batch 2). The Session log's line formats, which the
pane shares, are `log.line.*` in strings.json.

For the catalogue, these controls gained a `data-test` (no other change):
the sheet's Back (`dapp-sheet-back`), the (i) of a permission row
(`dapp-sheet-info-<id>`), of a notice's Build row, of Remove dApp's Action,
of a prompt's Action and Auto-approve rows and of the storage heading, the X
of a standing note (`dapps-note-dismiss`), and the copy buttons of a build
and of a long value.

Batch 2 added these (attribute only): on the details page `dapp-back`,
`dapp-homepage`, `dapp-source`, `dapp-author-link`, `safe-held-export`,
`safe-held-delete`, `safe-previous-delete`; on the log page `log-back` and
`dlog-row-head` on a row's first line; on the launcher `dapps-launcher`; on
freedom://files `files-page`, `files-sort` (and, until S26 replaced them
with a row's menu, `files-held-export` and `files-held-delete`), and one for
the options of each menu
(`files-export-choice`, `files-filter-option`, `log-filter-type-option`,
`log-filter-who-option`: `showMenu` takes an `itemTest`, and `dropdown`
gives `<its test>-option`); on freedom://publish `publish-staged-submit` and
`publish-staged-cancel`; in the window `swarm-perms-dapp-open` and Freedom
Agent's card (`agent-approval-action`, `-origin`, `-approve`).

## Running the suite

`npm run test:dapps` (scripts/test-dapps.js) runs every automated check in
order with no one at the keyboard: lint, the dapps, Swarm, Radicle and renderer
unit suites with the fixture tools, the harness specs (`test-e2e/dapps*.spec.js`,
including the fixtures' manual checks, the slow Files checks, the safe,
the storage prompt and the custody prompts), and the local live runs: Swarm on `bee dev` behind
`test-dapps/_tools/bee-dev-shim.js` with deferred uploads (the whole write
battery, GSOC included), Radicle on the isolated node, IPFS on a throwaway
Kubo, and the wallet connection with a seeded vault. `--network` adds the
mainnet web3 case. A missing prerequisite skips its stage with the reason;
the summary lands in `test-results/dapps-suite.md`.

By hand, `npm run guide:dapps` opens the test guide (`test-dapps/README.md`).
Its **Surfaces** dApp (`test-dapps/surfaces/`, `npm run guide:dapps -- --surfaces`)
is one page that raises every sheet, notice, prompt and banner state of the
pane on itself, a button each, without leaving its tab; a unit test keeps it
in step with the guide's inventory and with the banner's thirteen states.

## Not done yet

- Live origin checks all pass: `ipfs://`, `ipns://` and the ipns update
  notice on the real native node, fully locally against a throwaway Kubo
  (`test-dapps/_tools/live-ipfs-local.js`) or against the pinned builds and
  the public routers (`test-e2e/live/dapps-ipfs.spec.js`), `bzz://` on
  a local Bee dev node and, with `--node`, the full write battery (publish
  hook, feeds, signing, messaging) on a funded node another Freedom owns
  (`test-e2e/live/dapps-swarm.spec.js`, run by
  `test-dapps/_tools/live-swarm.js`), `web3://` on mainnet
  (`test-e2e/live/dapps-web3.spec.js`), Radicle seed and unseed against the
  isolated native node (`test-e2e/live/dapps-radicle.spec.js`); results in
  `test-dapps/README.md`. The harness covers the key forms, the root
  reference, the reference-driven notice and the manifest-hash fallback
  (`test-e2e/dapps-ipfs.spec.js`).
- Not consistently observed on the real network: GSOC delivery back to a
  light node's own subscription (the message came back in two funded runs of
  six). The dev-node run delivers it deterministically through
  `test-dapps/_tools/bee-dev-shim.js`, so the whole Swarm write battery runs
  unattended with no postage. Radicle signed writes are covered on the
  isolated node.
- The Radicle seed and unseed prompts name the RID only, not the
  repository's name (providers/radicle.md §9.1); the Agent's `dapp_files_read`
  returns text inline only up to 256 KiB and attaches larger text files.
- Not automated: the pane prompt for an Agent add and a Radicle write from a
  tab the Agent holds, which need a live Agent (the Files and Safe custody
  prompts run in the harness with the custody set from main); the OS dialogs
  behind Add files and Export in `freedom://files` (Add and the Safe's Export
  run with the dialog stubbed), and a paste of a copied file into a file
  manager (Copy runs with the clipboard stubbed); `swarm_sendPss` (needs a peer to target),
  `swarm_disconnect` and `radicle_disconnect` (they end the battery's own
  connection), and `radicle_commentPatch` (the fixture repository has no
  patch). Everything else the host does for dapps runs in `npm run
  test:dapps`: the development realm's wipe and port keys, private windows,
  missing and invalid manifests on an added dapp,
  `dapp_fetch`'s redirect, size and budget rules, the IPC policy per sender,
  and every other Swarm and Radicle method through the fixture batteries.
- Upstream, not this branch: a `--profile-dir` launch (and any profile
  outside the catalog) puts Radicle's home under the profile, and when its
  control-socket path passes the Unix limit the identity status call fails,
  so the sidebar shows "Set Up Your Identity" over an existing vault. The
  live fixtures work around it with a short `FREEDOM_RADICLE_DATA`.
- Upstream has no Settings-page list of Swarm or Radicle grants; the per-site
  Swarm permission screen (Wallet tab → Manage) is where SPEC.md §10.6's
  hand-off to the details page lives.
- Radicle's tile lists a seeded repository by its RID only (no name, no
  replication state); Swarm's **Postage used** is the bytes of the dApp's
  finished publishes, not an amount of postage; **Export this dApp's data**
  writes a folder, where its row says "as one file".
- The marker "Requires Freedom Browser v<release>^" cannot appear until a
  later build's `host-releases.js` names a release with a newer
  specification; this build always prints the specification's number.

Implementation feedback on the specification itself is kept in
`FreedomBrowserDappSpec/FEEDBACK.md`.
