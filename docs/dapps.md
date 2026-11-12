# Dapps (`window.dapp`)

Freedom implements the [Freedom Browser Dapp Specification](../../FreedomBrowserDappSpec/SPEC.md)
(specVersion `1`): a static site on `bzz:`, `ipfs:`, `ipns:` or `web3:`
that serves a `freedom-manifest/2` is a **dapp**, gets `window.dapp`, and is
granted access on one consent sheet in the Dapps sidebar pane.

## Where things live

| Part                                                                                       | Files                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dapp key, manifest fetch and validation, root reference, update notices, consent, dispatch | `src/main/dapps/core.js`, `dapp-key.js`, `manifest-fetcher.js`, `manifest-validator.js`, `manifest-signature.js`, `icon.js`                                                  |
| Stores (`dapps.json`, `dapp-grants.json`, `dapp-activity.json`)                            | `src/main/dapps/dapps-store.js`, `grants-store.js`, `activity-log.js`, `json-store.js`                                                                                       |
| Files provider (`dapp-files/`: encrypted private folders and shared pool)                  | `src/main/dapps/files-service.js`, `crypto-store.js`, `cid.js`, `mime-sniff.js`, `file-names.js`                                                                             |
| Prompts drawn by the chrome, one per window                                                | `src/main/dapps/prompt-broker.js`, `src/renderer/lib/dapps-ui.js`                                                                                                            |
| Shipped-provider integration (Swarm, Radicle, wallet)                                      | `src/main/dapps/shipped-providers.js`; hooks in `src/main/swarm/swarm-provider-ipc.js`, `src/main/swarm/permission-manifests.js`, `src/main/radicle/radicle-provider-ipc.js` |
| Page shim (`window.dapp`) and the internal pages' API                                      | `src/main/webview-preload.js` (`DAPP_INJECT_SOURCE`, `freedomAPI.dapps*` / `files*`)                                                                                         |
| Chrome bridge                                                                              | `src/main/preload.js` (`window.dapps`)                                                                                                                                       |
| Freedom Agent's shared-pool tools (`dapp_files_list` / `read` / `add`)                     | `src/main/dapps/agent-files.js`, `src/main/agent/pi-dapp-files-tools.js`; wired in `src/main/agent/freedom-agent-service.js`                                                 |
| Dapps tab under the shipped prompt screens; Swarm permission screen hand-off               | `src/renderer/lib/dapps-tab.js`; callers in `wallet/swarm-connect.js`, `radicle-consent.js`, `wallet/permission-manage.js`                                                   |
| Surfaces                                                                                   | Dapps pane and sheet in `src/renderer/index.html` + `styles/dapps.css`; `src/renderer/pages/dapps.html` (launcher and details), `files.html` (explorer)                      |
| Capability registry                                                                        | `src/main/dapps/registry.json` (a copy of the specification's)                                                                                                               |

## Wire

- Page → main: `window.dapp.request({ method, params })` posts to the
  webview preload, which invokes `dapp:request`. Main derives the dapp key
  from the sender frame, never from the page.
- Main → page: `dapp:event` (`capabilitiesChanged`, `updatePending`,
  `updateApplied`, `files:changed`).
- Main → chrome: `dapps:prompt` with a token; chrome answers with
  `dapps:prompt-answer`. One sheet per window; a sheet dies with its tab.
- Chrome and the internal pages read and change grants over `dapps:*`
  (allow-listed per page in `src/main/ipc-sender-policy.js`).

## Development realm

The Dapps pane's **Development realm** toggle (setting `dappsDeveloperRealm`,
off by default, in the collapsed **Developer settings** group) admits
`http://<label>.localhost[:port]` pages as dapps keyed `dev:<label>`, with
their own private folders and their own shared pool. While it is on,
`getPermissionKey` itself emits `dev:<label>` for such an origin, in both
processes, so the shipped Swarm, Radicle, wallet and site-permission stores
agree on the key with no mapping layer (SPEC.md §3.6). **Wipe dev data**
removes all of it. Fixtures: `test-dapps/README.md`.

## Encryption at rest

The Files data key is wrapped by Electron's `safeStorage` and kept as
`dapp-files/key.enc`. On a weak (`basic_text`) or absent credential store the
provider still works and the pane summary and every details page show a
persistent "not protected by the OS keychain" warning (SPEC.md §8.1). With no
store at all the key is kept plain in a user-only file (`FDK0` envelope) and
is wrapped on the first start that has a store; the key itself is unchanged,
so stored files need no re-encryption.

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
- Not consistently observed live: GSOC delivery back to a light node's own
  subscription (the send, its prompt and the subscription are covered; the
  message came back in two runs of six). Radicle signed writes are covered
  on the isolated node.
- Upstream, not this branch: a `--profile-dir` launch (and any profile
  outside the catalog) puts Radicle's home under the profile, and when its
  control-socket path passes the Unix limit the identity status call fails,
  so the sidebar shows "Set Up Your Identity" over an existing vault. The
  live fixtures work around it with a short `FREEDOM_RADICLE_DATA`.
- Upstream has no Settings-page list of Swarm or Radicle grants; the per-site
  Swarm permission screen (Wallet tab → Manage) is where SPEC.md §10.6's
  hand-off to the details page lives.
- Styling of the pane, sheet, launcher, details page and explorer is a
  plain first pass.

Implementation feedback on the specification itself is kept in
`FreedomBrowserDappSpec/FEEDBACK.md`.
