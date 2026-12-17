import { templateById } from '../dist/live-board-templates.mjs';

const plain = (value) =>
  String(value ?? '')
    // eslint-disable-next-line no-control-regex -- rejects or strips control characters on purpose
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const xml = (value) =>
  plain(value).replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
      })[c],
  );
const papers = ['#e2f2e9', '#e8e5f7', '#fff0c9', '#f6e5df', '#dfeef5'];

// SVG text has no automatic wrapping. Bound excerpts so long responses never
// escape their paper card, and escape every piece of saved classroom content.
function textLines(
  value,
  x,
  y,
  width,
  { size = 22, max = 4, fill = '#18364a', weight = 400 } = {},
) {
  const limit = Math.max(8, Math.floor(width / (size * 0.55))),
    words = plain(value).split(' '),
    lines = [];
  let line = '';
  for (const word of words) {
    const pieces = Array.from(word);
    if (line && line.length + word.length + 1 > limit) {
      lines.push(line);
      line = '';
    }
    while (pieces.length > limit) {
      if (line) {
        lines.push(line);
        line = '';
      }
      lines.push(pieces.splice(0, limit).join(''));
    }
    const rest = pieces.join('');
    if (rest) line += (line ? ' ' : '') + rest;
  }
  if (line) lines.push(line);
  if (lines.length > max) {
    lines.length = max;
    lines[max - 1] =
      lines[max - 1].slice(0, Math.max(1, limit - 1)).trimEnd() + '…';
  }
  return `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}">${lines.map((line, i) => `<tspan x="${x}" dy="${i ? Math.round(size * 1.35) : 0}">${xml(line)}</tspan>`).join('')}</text>`;
}

function card(post, label, x, y, width, height, index) {
  const body =
    plain(post.text) ||
    (post.imageId
      ? 'Image response — open the saved board.'
      : post.url
        ? 'Linked resource — open the saved board.'
        : '');
  const paired = post.character ? body + ' → ' + plain(post.character) : body;
  const heading = post.title || label || 'Response',
    contentTop = y + 72;
  return `<rect x="${x + 3}" y="${y + 5}" width="${width}" height="${height}" rx="8" fill="#17394a10"/><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="${papers[index % papers.length]}" stroke="#24445918"/>
 ${textLines(heading, x + 18, y + 29, width - 36, { size: 19, max: 2, weight: 700 })}
 ${textLines(paired, x + 18, contentTop, width - 36, { size: 21, max: Math.max(2, Math.floor((height - 120) / 28)) })}
 ${textLines(post.authorName || 'Class response', x + 18, y + height - 18, width - 36, { size: 16, max: 1, fill: '#526977' })}`;
}

export function snapshotThumbnail(snapshot) {
  const template = templateById(snapshot.template),
    posts = snapshot.posts || [],
    sections = template?.sections || [];
  const grouped =
    ['venn', 'mountain', 'flow', 'columns'].includes(template?.layout) &&
    sections.length > 0 &&
    sections.length <= 5;
  const cols = grouped ? sections.length : 3,
    gap = 20,
    padding = 32,
    width = (1280 - padding * 2 - gap * (cols - 1)) / cols;
  let shown = 0,
    content;
  if (grouped) {
    content = sections
      .map((section, index) => {
        const x = padding + index * (width + gap),
          label = snapshot.sectionLabels?.[section.id] || section.label;
        const rows = posts
          .filter((post) => post.stage === section.id)
          .sort(
            (a, b) =>
              (a.position ?? a.createdAt ?? 0) -
              (b.position ?? b.createdAt ?? 0),
          );
        const visible = rows.slice(0, 2);
        shown += visible.length;
        return `<rect x="${x}" y="105" width="${width}" height="536" rx="12" fill="#ffffff70"/>${textLines(label, x + 14, 134, width - 28, { size: 21, max: 2, weight: 700 })}${visible.map((post, i) => card(post, 'Response', x + 10, 182 + i * 228, width - 20, 210, index)).join('')}${!rows.length ? textLines('No responses saved', x + 16, 222, width - 32, { size: 17, max: 2, fill: '#6b7e87' }) : ''}`;
      })
      .join('');
  } else {
    const visible = posts.slice(0, 6);
    shown = visible.length;
    content = visible
      .map((post, i) =>
        card(
          post,
          snapshot.sectionLabels?.[post.stage] ||
            sections.find((s) => s.id === post.stage)?.label,
          padding + (i % cols) * (width + gap),
          110 + Math.floor(i / cols) * 270,
          width,
          250,
          i,
        ),
      )
      .join('');
    if (!posts.length)
      content = textLines(
        'No responses were saved for this activity.',
        padding,
        160,
        1180,
        { size: 24, max: 2, fill: '#6b7e87' },
      );
  }
  const count =
      posts.length +
      ' ' +
      (posts.length === 1 ? 'contribution' : 'contributions'),
    note =
      shown < posts.length
        ? `Preview of ${shown} · Open saved board to see all responses`
        : 'Saved responses';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720" role="img" aria-label="${xml(snapshot.title)} saved responses"><rect width="1280" height="720" rx="18" fill="#f7f5ef"/><g font-family="system-ui,sans-serif">${textLines(snapshot.title, padding, 48, 1216, { size: 29, max: 1, weight: 700 })}${textLines(snapshot.bookTitle || 'Evidence of learning', padding, 80, 1216, { size: 18, max: 1, fill: '#60716e' })}${content}<path d="M32 663H1248" stroke="#d9e1dc"/>${textLines(count, padding, 696, 340, { size: 17, max: 1, fill: '#526977' })}${textLines(note, 430, 696, 818, { size: 17, max: 1, fill: '#526977' })}</g></svg>`;
}
