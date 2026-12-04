// What of a saved page is the dApps work's, for the two catalogues
// (strings.json, controls.json). A page holds more than its surface: the
// label in the address bar is saved with the bar around it, and the pane with
// the sidebar it sits in.

'use strict';

const classes = (node) => (node.attrs.class || '').split(/\s+/).filter(Boolean);

// Read under one element of the saved root, named by its data-test.
const ROOTS = { indicator: 'dapp-indicator' };

// Upstream's, around the pane: the sidebar's other tab and its close button.
const upstream = (node) =>
  node.attrs.id === 'sidebar-close' ||
  (classes(node).includes('sidebar-tab') && node.attrs['data-tab'] !== 'dapps');

module.exports = { ROOTS, upstream };
