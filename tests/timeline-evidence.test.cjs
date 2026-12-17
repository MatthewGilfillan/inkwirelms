const { test } = require('node:test'),
  assert = require('node:assert/strict');

test('lesson evidence keeps the final snapshot and title when a board is reused or renamed', async () => {
  const { boardEvidenceHTML } = await import('../dist/timeline-view.js');
  const lesson = {
    id: 'lesson-1',
    session: {
      snapshots: [
        {
          boardId: 'board-1',
          snapshotId: 'original',
          title: 'Original activity',
          count: 1,
        },
      ],
    },
  };
  const html = boardEvidenceHTML('class-1', lesson, [
    {
      id: 'board-1',
      lessonId: 'lesson-2',
      title: 'Renamed activity',
      snapshots: [{ id: 'newer', count: 8 }],
    },
  ]);
  assert.match(html, /thumbnail\/original/);
  assert.match(html, /snapshotId=original/);
  assert.match(html, /Original activity/);
  assert.match(html, /1 contribution</);
  assert.doesNotMatch(html, /newer|Renamed activity/);
});

test('saved response previews use captured labels and escape classroom text as SVG text', async () => {
  const { snapshotThumbnail } = await import('../src/live-board-thumbnail.mjs');
  const snapshot = {
    title: 'Our comparison',
    template: 'venn-diagram',
    sectionLabels: { s1: 'Opal & Gloria' },
    posts: [
      {
        stage: 's1',
        title: 'A shared choice',
        text: 'They both help others.',
        authorName: 'Maya <script>',
        character: '<img onerror="x">',
      },
    ],
  };
  const svg = snapshotThumbnail(snapshot);
  assert.match(svg, /Opal &amp; Gloria/);
  assert.match(svg, /They both help/);
  assert.match(svg, /Maya &lt;script&gt;/);
  assert.doesNotMatch(svg, /<script|<img|<foreignObject/);
  assert.match(svg, /1 contribution/);
  const long = snapshotThumbnail({
    ...snapshot,
    posts: Array.from({ length: 9 }, () => snapshot.posts[0]),
  });
  assert.match(long, /Preview of 2/);
  assert.match(long, /9 contributions/);
});
