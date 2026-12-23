/**
 * How big a picked picture may be, for art that is re-encoded before it is sent. That is
 * why it can be more than the server takes (MAX_IMAGE_DATA_URL_LENGTH in lib/media.ts,
 * about 6.3 MB of file): what goes up is the encoder's own, much smaller, output. This
 * only spares a phone decoding something enormous. Depth files are sent as they are, so
 * they have their own limit, MAX_LAYER_BYTES.
 */
export const MAX_IMAGE_BYTES = 8_800_000;
export const MAX_IMAGE_MB = Math.round(MAX_IMAGE_BYTES / 100_000) / 10;

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const IMAGE_ACCEPT = IMAGE_TYPES.join(",");

/**
 * Some browsers report an empty MIME type for dragged files, so the extension
 * stands in rather than silently dropping the file.
 */
export function isUploadImage(file: File): boolean {
  return IMAGE_TYPES.includes(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
}
