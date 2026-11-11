/**
 * CIDv1 of a file's bytes (providers/files.md §8.5): raw leaves, sha2-256,
 * Kubo's default UnixFS chunking (256 KiB chunks, balanced layout, 174
 * links per node), so the result equals `ipfs add --cid-version 1` for the
 * same file. A file of one chunk or fewer is a single raw block
 * (`bafkrei…`); larger files are a dag-pb UnixFS tree (`bafybei…`).
 *
 * dag-pb and UnixFS are encoded by hand (the protobuf subset is tiny) so
 * the main process takes no new dependency.
 */

const crypto = require('crypto');
const { cidV1BytesToBase32 } = require('../../shared/cid-utils');

const CHUNK = 262144;
const MAX_LINKS = 174;
const CODEC_RAW = 0x55;
const CODEC_DAG_PB = 0x70;

function varint(n) {
  const out = [];
  let v = typeof n === 'bigint' ? n : BigInt(n);
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest();
}

function cidBytes(codec, digest) {
  return Buffer.concat([varint(1), varint(codec), varint(0x12), varint(digest.length), digest]);
}

// Protobuf field helpers (wire types: 0 varint, 2 length-delimited).
function fieldBytes(fieldNo, bytes) {
  return Buffer.concat([varint((fieldNo << 3) | 2), varint(bytes.length), bytes]);
}
function fieldVarint(fieldNo, n) {
  return Buffer.concat([varint(fieldNo << 3), varint(n)]);
}

/** UnixFS `Data` message for a file stub node: Type=File, filesize, blocksizes. */
function unixfsFileData(filesize, blocksizes) {
  const parts = [fieldVarint(1, 2), fieldVarint(3, filesize)];
  for (const b of blocksizes) parts.push(fieldVarint(4, b));
  return Buffer.concat(parts);
}

/** dag-pb PBNode: Links (field 2, repeated, first) then Data (field 1). */
function dagPbNode(links, data) {
  const parts = [];
  for (const l of links) {
    // PBLink: Hash (1, bytes), Name (2, string), Tsize (3, uint64).
    const link = Buffer.concat([
      fieldBytes(1, l.cid),
      fieldBytes(2, Buffer.alloc(0)),
      fieldVarint(3, l.tsize),
    ]);
    parts.push(fieldBytes(2, link));
  }
  parts.push(fieldBytes(1, data));
  return Buffer.concat(parts);
}

/**
 * Computes the CIDv1 (base32 string) of `bytes`, plus the DAG size for
 * callers that want it.
 * @param {Buffer|Uint8Array} bytes
 * @returns {string}
 */
function cidOf(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length <= CHUNK) {
    return cidV1BytesToBase32(cidBytes(CODEC_RAW, sha256(buf)));
  }
  // Leaves: raw chunks. Each layer node: { cid, tsize, filesize }.
  let layer = [];
  for (let off = 0; off < buf.length; off += CHUNK) {
    const chunk = buf.subarray(off, Math.min(off + CHUNK, buf.length));
    layer.push({
      cid: cidBytes(CODEC_RAW, sha256(chunk)),
      tsize: chunk.length,
      filesize: chunk.length,
    });
  }
  while (layer.length > 1) {
    const next = [];
    for (let i = 0; i < layer.length; i += MAX_LINKS) {
      const group = layer.slice(i, i + MAX_LINKS);
      const filesize = group.reduce((a, n) => a + n.filesize, 0);
      const node = dagPbNode(
        group.map((n) => ({ cid: n.cid, tsize: n.tsize })),
        unixfsFileData(
          filesize,
          group.map((n) => n.filesize)
        )
      );
      const tsize = node.length + group.reduce((a, n) => a + n.tsize, 0);
      next.push({ cid: cidBytes(CODEC_DAG_PB, sha256(node)), tsize, filesize });
    }
    layer = next;
  }
  return cidV1BytesToBase32(layer[0].cid);
}

module.exports = { cidOf, CHUNK, MAX_LINKS };
