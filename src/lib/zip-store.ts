// A zip with nothing compressed in it. Card art is already compressed, so squeezing it
// again would only cost a phone time, and a store-only zip is small enough to write here
// rather than add a dependency for.

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const VERSION = 20;
/** Names are UTF-8. */
const UTF8_NAMES = 0x0800;
/** 1 January 1980, the earliest day the format can say. A zero is not a date. */
const NO_DATE = 0x0021;

/** Little-endian fields, as [size in bytes, value]. */
function record(fields: [2 | 4, number][]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(fields.reduce((total, [size]) => total + size, 0));
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return bytes;
}

/**
 * Pack `files` into one zip. Names have to be unique, and the total under 4 GB.
 *
 * The pictures stay Blobs all the way through, which a browser may keep on disk. Only
 * one at a time is read into memory, for its checksum: joining a whole set of art into
 * one array is what would kill the tab on a phone.
 */
export async function storeZip(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const parts: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const { name, blob } of files) {
    const label = new TextEncoder().encode(name);
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    // The part both records share, from the version to the length of the name.
    const shared: [2 | 4, number][] = [
      [2, VERSION],
      [2, UTF8_NAMES],
      [2, 0], // stored, not compressed
      [2, 0], // time
      [2, NO_DATE],
      [4, crc],
      [4, blob.size],
      [4, blob.size],
      [2, label.length],
      [2, 0], // no extra field
    ];
    const local = record([[4, 0x04034b50], ...shared]);
    const entry = record([
      [4, 0x02014b50],
      [2, VERSION],
      ...shared,
      [2, 0], // no comment
      [2, 0], // disk
      [2, 0], // internal attributes
      [4, 0], // external attributes
      [4, offset],
    ]);
    parts.push(local, label, blob);
    directory.push(entry, label);
    offset += local.length + label.length + blob.size;
    directorySize += entry.length + label.length;
  }
  const end = record([
    [4, 0x06054b50],
    [2, 0], // this disk
    [2, 0], // the directory's disk
    [2, files.length],
    [2, files.length],
    [4, directorySize],
    [4, offset],
    [2, 0], // no comment
  ]);
  return new Blob([...parts, ...directory, end], { type: "application/zip" });
}
