import { describe, expect, it } from '@jest/globals';
import { INITIAL_POST_PHOTO_ZOOM, MAX_POST_PHOTO_ZOOM, movePostPhoto } from '../src/post-photo-zoom';

describe('Post photo touch zoom', () => {
  const viewport = { width: 320, height: 480 };
  const photo = { width: 320, height: 200 };
  const pinch = { x: 200, y: 240, distance: 40, fingers: 2 };
  const drag = { x: 40, y: 40, distance: 0, fingers: 1 };

  it('keeps the point under the fingers anchored while zooming', () => {
    expect(movePostPhoto(INITIAL_POST_PHOTO_ZOOM, pinch, { ...pinch, distance: 80 }, viewport, photo))
      .toEqual({ scale: 2, x: -40, y: 0 });
  });

  it('limits zoom and recenters when zoomed back out', () => {
    const zoomed = movePostPhoto(INITIAL_POST_PHOTO_ZOOM, pinch, { ...pinch, distance: 400 }, viewport, photo);
    expect(zoomed.scale).toBe(MAX_POST_PHOTO_ZOOM);
    expect(movePostPhoto(zoomed, pinch, { ...pinch, distance: 1 }, viewport, photo)).toEqual(INITIAL_POST_PHOTO_ZOOM);
  });

  it('pans only within the enlarged image and does not jump when a finger lifts', () => {
    const zoomed = { scale: 2, x: 0, y: 0 };
    expect(movePostPhoto(zoomed, drag, { ...drag, x: 1000, y: -1000 }, viewport, photo))
      .toEqual({ scale: 2, x: 160, y: 0 });
    expect(movePostPhoto(zoomed, pinch, drag, viewport, photo)).toEqual(zoomed);
  });
});
