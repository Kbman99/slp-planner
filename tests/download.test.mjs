import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader;
let downloadTextFile;

before(async () => {
  loader = await createTestLoader();
  ({ downloadTextFile } = await loader.load('/src/lib/download.ts'));
});

after(() => loader.close());

function withMockBrowser({ clickThrows = false } = {}, fn) {
  const prevDoc = globalThis.document;
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;
  const blobs = [];
  const revoked = [];
  let anchor = null;

  URL.createObjectURL = (blob) => {
    blobs.push(blob);
    return 'blob:mock-url';
  };
  URL.revokeObjectURL = (url) => {
    revoked.push(url);
  };
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'a');
      anchor = {
        href: '',
        download: '',
        clicked: false,
        click() {
          this.clicked = true;
          if (clickThrows) throw new Error('click failed');
        },
      };
      return anchor;
    },
  };

  try {
    fn({ blobs, revoked, getAnchor: () => anchor });
  } finally {
    globalThis.document = prevDoc;
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
  }
}

test('downloadTextFile sets MIME type, filename, clicks anchor, and revokes URL synchronously', async () => {
  let blobText = '';
  let blobType = '';
  let anchorState = null;
  let revokedUrls = [];

  withMockBrowser({}, ({ blobs, revoked, getAnchor }) => {
    downloadTextFile('slp-planner-backup-2026-12-10.json', '{"ok":true}', 'application/json');
    assert.equal(blobs.length, 1);
    blobType = blobs[0].type;
    anchorState = { ...getAnchor() };
    revokedUrls = [...revoked];
    blobText = blobs[0];
  });

  assert.equal(blobType, 'application/json');
  assert.equal(await blobText.text(), '{"ok":true}');
  assert.equal(anchorState.href, 'blob:mock-url');
  assert.equal(anchorState.download, 'slp-planner-backup-2026-12-10.json');
  assert.equal(anchorState.clicked, true);
  assert.deepEqual(revokedUrls, ['blob:mock-url']);
});

test('downloadTextFile revokes object URL even if anchor click throws', () => {
  withMockBrowser({ clickThrows: true }, ({ revoked }) => {
    assert.throws(() => downloadTextFile('calendar.ics', 'BEGIN:VCALENDAR', 'text/calendar'), /click failed/);
    assert.deepEqual(revoked, ['blob:mock-url']);
  });
});
