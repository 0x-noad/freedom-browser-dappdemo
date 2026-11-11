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
off by default) admits `http://<label>.localhost[:port]` pages as dapps
keyed `dev:<label>`, with their own private folders and their own shared
pool. **Wipe dev data** removes all of it. Fixtures: `test-dapps/README.md`.

## Not done yet

- Freedom Agent's own tools for the shared pool (the grant record and
  switches exist; custody is enforced for Files writes).
- Settings' shipped grant lists linking an added dapp's rows to its details
  page (SPEC.md §10.6); hiding the Wallet-tab Swarm row for an added dapp.
- A Settings row for the developer realm (the playbook keeps developer
  switches out of Settings; the pane toggle is the setting).
- `web3://` inline manifests and `dapp_fetch` are implemented but untested
  against a chain; `ipns://<key>` root references rely on the gateway's
  `X-Ipfs-Roots` header.
- Styling of the pane, sheet, launcher, details page and explorer is a
  plain first pass.

Implementation feedback on the specification itself is kept in
`FreedomBrowserDappSpec/FEEDBACK.md`.
