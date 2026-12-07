import type { PhotoSize } from './post-photo-layout';

export const MAX_POST_PHOTO_ZOOM = 4;
export const INITIAL_POST_PHOTO_ZOOM = { scale: 1, x: 0, y: 0 };

type Zoom = typeof INITIAL_POST_PHOTO_ZOOM;
type TouchFrame = { x: number; y: number; distance: number; fingers: number };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function movePostPhoto(
  zoom: Zoom,
  previous: TouchFrame,
  current: TouchFrame,
  viewport: PhotoSize,
  photo: PhotoSize,
): Zoom {
  if (previous.fingers !== current.fingers) return zoom;

  const scale = previous.distance > 0 && current.distance > 0
    ? clamp(zoom.scale * current.distance / previous.distance, 1, MAX_POST_PHOTO_ZOOM)
    : zoom.scale;
  const ratio = scale / zoom.scale;
  const limitX = Math.max(0, (photo.width * scale - viewport.width) / 2);
  const limitY = Math.max(0, (photo.height * scale - viewport.height) / 2);
  const x = current.x - viewport.width / 2 - (previous.x - viewport.width / 2 - zoom.x) * ratio;
  const y = current.y - viewport.height / 2 - (previous.y - viewport.height / 2 - zoom.y) * ratio;
  return {
    scale,
    x: limitX ? clamp(x, -limitX, limitX) : 0,
    y: limitY ? clamp(y, -limitY, limitY) : 0,
  };
}
