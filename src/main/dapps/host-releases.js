/**
 * The host's own releases and the specVersion each implements (SPEC.md §4.2;
 * FEEDBACK row 101). A manifest that asks for a newer specification than this
 * build has is marked with the release the user needs, "Requires Freedom
 * Browser v<release>^" (`^`: that release or a later one), when this table
 * names a release that implements it; when it names none, with the
 * specification's own number.
 *
 * A build only knows the releases that existed when it was cut: add a row for
 * every release that raises the specVersion.
 */

const HOST_RELEASES = Object.freeze([Object.freeze({ release: '0.8.8', specVersion: '1' })]);

const isSpecVersion = (v) => typeof v === 'string' && /^\d+$/.test(v);

function compareReleases(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** The earliest release in `table` that implements `specVersion` or a later one, or null. */
function releaseForSpec(specVersion, table = HOST_RELEASES) {
  if (!isSpecVersion(specVersion)) return null;
  const fit = (table || [])
    .filter(
      (r) => r && isSpecVersion(r.specVersion) && Number(r.specVersion) >= Number(specVersion)
    )
    .sort((a, b) => compareReleases(a.release, b.release));
  return fit.length ? fit[0].release : null;
}

/**
 * The marker for a manifest whose `minSpecVersion` this build does not
 * implement: on the consent sheet, on the update notice and as the helper of
 * the **Update Freedom** state. The release when the table names one, the
 * specification's number when it does not.
 */
function requiresFreedomLine(minSpecVersion, table = HOST_RELEASES) {
  const release = releaseForSpec(minSpecVersion, table);
  if (release) return `Requires Freedom Browser v${release}^`;
  return isSpecVersion(minSpecVersion)
    ? `Requires Freedom BrowserSpec v${minSpecVersion}.`
    : 'Requires a newer Freedom.';
}

module.exports = { HOST_RELEASES, releaseForSpec, requiresFreedomLine };
