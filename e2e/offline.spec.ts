import { fileURLToPath } from 'node:url';
import { scanForCdnUrls } from '../build/externalUrls';
import { expect, test } from './fixtures';

// The same scan as src/ocr/offline.test.ts, but here the build always exists.
test('the build output, source and index.html contain no CDN URLs', () => {
  expect(
    scanForCdnUrls(fileURLToPath(new URL('..', import.meta.url)), { includeDist: true }),
  ).toEqual([]);
});
