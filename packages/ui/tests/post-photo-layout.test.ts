import { describe, expect, it } from '@jest/globals';
import { FEED_PHOTO_MAX_HEIGHT, fitPostPhoto } from '../src/post-photo-layout';

describe('Post photo layout', () => {
  it('shows wide photos at the available width without changing their proportions', () => {
    expect(fitPostPhoto({ width: 1600, height: 900 }, 320, FEED_PHOTO_MAX_HEIGHT))
      .toEqual({ width: 320, height: 180 });
  });

  it('shrinks tall feed images in both directions so the entire photo fits', () => {
    expect(fitPostPhoto({ width: 900, height: 1600 }, 360, FEED_PHOTO_MAX_HEIGHT))
      .toEqual({ width: 225, height: 400 });
  });

  it('uses full width and natural height in post detail', () => {
    expect(fitPostPhoto({ width: 900, height: 1600 }, 360)).toEqual({ width: 360, height: 640 });
  });

  it('adjusts to a narrower layout and ignores missing measurements', () => {
    const square = { width: 1200, height: 1200 };
    expect(fitPostPhoto(square, 900, FEED_PHOTO_MAX_HEIGHT)).toEqual({ width: 400, height: 400 });
    expect(fitPostPhoto(square, 320, FEED_PHOTO_MAX_HEIGHT)).toEqual({ width: 320, height: 320 });
    expect(fitPostPhoto(square, 0)).toBeUndefined();
    expect(fitPostPhoto({ width: 0, height: 400 }, 320)).toBeUndefined();
  });
});
