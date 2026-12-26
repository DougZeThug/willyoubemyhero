import { introPictureNames, type IntroFile } from "./intro-file";
import type { Pictures } from "./stage";
import { nth } from "./timeline";

/** Well over twice the largest there is. A larger one is a mistake a phone would run out of memory on. */
const MAX_SIDE = 4096;

async function decode(blob: Blob, url: string): Promise<HTMLImageElement> {
  const image = new Image();
  await new Promise<void>((done, fail) => {
    image.onload = () => done();
    image.onerror = () => fail(new Error(`a picture of ${blob.size} bytes does not load`));
    image.src = url;
  });
  // A browser may turn this down for a picture it goes on to draw, when it has too many in hand.
  // So a no is only believed when the bytes will not decode by themselves either.
  await image.decode().catch(async () => (await createImageBitmap(blob)).close());
  const { naturalWidth: w, naturalHeight: h } = image;
  if (w > MAX_SIDE || h > MAX_SIDE) throw new Error(`a picture is ${w} by ${h}`);
  return image;
}

/**
 * A film's pictures, decoded. Rejects if one of them will not. `release` lets go of the copies
 * they were read from, once they are on the GPU.
 */
export async function decodeIntroPictures(
  file: IntroFile,
): Promise<{ pictures: Pictures; release: () => void }> {
  const urls: string[] = [];
  const release = () => {
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  };
  const open = (name: string) => {
    const bytes = file.pictures[name];
    if (!bytes) throw new Error(`no ${name} picture`);
    const type = bytes[0] === 0x89 ? "image/png" : "image/webp";
    const blob = new Blob([bytes.slice()], { type });
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return decode(blob, url);
  };
  try {
    const names = introPictureNames(file.meta);
    const images = await Promise.all(names.map(open));
    const at = (name: string) => nth(images, names.indexOf(name));
    return {
      pictures: {
        plate: at("plate"),
        "plate-soft": at("plate-soft"),
        "plate-aux": at("plate-aux"),
        player: at("player"),
        "player-n": at("player-n"),
        "player-z": at("player-z"),
        frame: at("frame"),
        "frame-id": at("frame-id"),
        name: at("name"),
        table: file.meta.table && at("table"),
        fx: file.meta.fx && at("fx"),
        blank: file.meta.blank ? at("blank") : undefined,
        props: file.meta.props.map((_, i) => at(`prop${i}`)),
      },
      release,
    };
  } catch (e) {
    release();
    throw e;
  }
}
