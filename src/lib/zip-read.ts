// The other half of zip-store: what is inside a zip somebody picked. Ninety cards with their
// depth files are close to three hundred files, and a phone can pick one zip far more easily.

/** The fixed part of each record, without the names that follow it. */
const END_SIZE = 22;
const ENTRY_SIZE = 46;
const LOCAL_SIZE = 30;
/** The end record can be followed by a comment, whose length is two bytes. */
const MAX_COMMENT = 0xffff;

const END_MARK = 0x06054b50;
const ENTRY_MARK = 0x02014b50;

const STORED = 0;
const DEFLATED = 8;

export type ZipEntry = { path: string; read: () => Promise<Blob> };

const viewOf = async (blob: Blob) => new DataView(await blob.arrayBuffer());

function findEnd(tail: DataView): number {
  for (let at = tail.byteLength - END_SIZE; at >= 0; at -= 1) {
    if (tail.getUint32(at, true) !== END_MARK) continue;
    // The comment can hold the same four bytes. Only the real record's comment ends with the zip.
    if (at + END_SIZE + tail.getUint16(at + 20, true) === tail.byteLength) return at;
  }
  throw new Error("That is not a zip this app can read.");
}

async function readEntry(zip: Blob, at: number, size: number, method: number): Promise<Blob> {
  // The local record has name and extra lengths of its own, and the extra part can differ from
  // the one in the directory, so where the bytes start has to be read here.
  const local = await viewOf(zip.slice(at, at + LOCAL_SIZE));
  const start = at + LOCAL_SIZE + local.getUint16(26, true) + local.getUint16(28, true);
  const bytes = zip.slice(start, start + size);
  if (method === STORED) return bytes;
  return new Response(bytes.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
}

/** Every file in a zip, by its path. Nothing is unpacked before `read` is called. */
export async function openZip(zip: Blob): Promise<ZipEntry[]> {
  const tail = await viewOf(zip.slice(Math.max(0, zip.size - END_SIZE - MAX_COMMENT)));
  const end = findEnd(tail);
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const from = tail.getUint32(end + 16, true);
  const directory = await viewOf(zip.slice(from, from + size));

  const entries: ZipEntry[] = [];
  let at = 0;
  for (let n = 0; n < count; n += 1) {
    if (at + ENTRY_SIZE > directory.byteLength || directory.getUint32(at, true) !== ENTRY_MARK) {
      throw new Error("That zip is damaged. Download it again.");
    }
    const method = directory.getUint16(at + 10, true);
    const packed = directory.getUint32(at + 20, true);
    const nameSize = directory.getUint16(at + 28, true);
    const local = directory.getUint32(at + 42, true);
    const name = new Uint8Array(directory.buffer, at + ENTRY_SIZE, nameSize);
    const path = new TextDecoder().decode(name);
    at += ENTRY_SIZE + nameSize + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true); // prettier-ignore

    // Folders, and the shadow copy of every file that a Mac puts beside the real ones.
    const file = path.slice(path.lastIndexOf("/") + 1);
    if (!file || file.startsWith(".") || path.startsWith("__MACOSX/")) continue;
    if (method !== STORED && method !== DEFLATED) {
      throw new Error("That zip is packed in a way this app cannot read.");
    }
    entries.push({ path, read: () => readEntry(zip, local, packed, method) });
  }
  return entries;
}
