# Provider icons

`swarm.svg` and `radicle.svg` are the dApp specification's own files
(`providers/icons/` there, named per provider in its `registry.json` as
`icon`; `SPEC.md` §12.2). They are copied unchanged: wherever the dApps pane
or a dApps page marks Swarm or Radicle with an icon, it draws these files as
images, never a drawing of its own, and never recolours them for a theme or a
state.

Do not edit them here. To update one, copy the specification's file over it;
`src/main/dapps/capability-registry.test.js` compares the two byte for byte
when the specification's checkout is beside this one.

Safe and Files have no icon in the specification: theirs are this host's.
