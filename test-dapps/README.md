# Dapp conformance fixtures

One static dapp per area of the Freedom Browser Dapp Specification, served
from `serve.js` so that each folder is its own origin:

```bash
node test-dapps/serve.js 8768
```

With the **Development realm** toggle on in the Dapps pane, open
`http://<folder>.localhost:8768/` in Freedom; the dapp key is `dev:<folder>`.
Bare `http://localhost:8768/` lists the fixtures.

| Folder        | What it checks                                                                                                                                                            | Needs                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `core/`       | SPEC.md core: detection, `dapp_*` methods, error shape, consent, decline cache, events, update notice (bump the version in its manifest and reload)                       | nothing                                                                 |
| `files/`      | every `files_*` method, scopes, conditional writes, type sniffing, quota and rate-limit errors, change events (copied from `FreedomBrowserDappSpec/examples/files`)       | nothing                                                                 |
| `signed/`     | a signed manifest; re-sign with `_tools/sign-manifest.js` under another seed to raise the signing-key warning                                                             | nothing                                                                 |
| `swarm/`      | the four Swarm rows on the unified sheet, `swarm_requestAccess` without a second prompt, publish and the publish hook, feeds, messaging (copied from the spec's examples) | a running Bee/Ant node with a usable postage batch for the write checks |
| `radicle/`    | the two Radicle rows, seed records, the unseed rule (copied from the spec's examples)                                                                                     | the Radicle integration enabled; a public RID                           |
| `nomanifest/` | a site with no manifest: `window.dapp` exists, public tier only, `4100 no_manifest` on a request                                                                          | nothing                                                                 |
| `legacy/`     | a `freedom-manifest/1` site: not a dapp (SPEC.md §4.8)                                                                                                                    | nothing                                                                 |

`test-e2e/dapps.spec.js` drives `core`, `files`, `signed`, `swarm` (unified
sheet and grant projection only), `nomanifest` and `legacy` through the
Playwright harness:

```bash
npx playwright test --project=harness test-e2e/dapps.spec.js
```

`_tools/sign-manifest.js <manifest.json> <seed-hex|->` signs a manifest
(SPEC.md §4.6) with the host's own canonicaliser and verifier.
