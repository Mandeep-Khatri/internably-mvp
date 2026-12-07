export type PhotoSize = { width: number; height: number };

export const FEED_PHOTO_MAX_HEIGHT = 400;

export function fitPostPhoto(
  source: PhotoSize,
  availableWidth: number,
  maxHeight = Number.POSITIVE_INFINITY,
): PhotoSize | undefined {
  if (![source.width, source.height, availableWidth].every((value) => Number.isFinite(value) && value > 0)
    || !(maxHeight > 0)) return undefined;

  const fullWidthHeight = (availableWidth / source.width) * source.height;
  if (fullWidthHeight <= maxHeight) return { width: availableWidth, height: fullWidthHeight };

  return { width: (maxHeight / source.height) * source.width, height: maxHeight };
}
