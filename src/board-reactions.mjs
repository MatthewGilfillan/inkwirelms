export const boardReactions = [
  { id: 'like', label: 'Like', emoji: '👍' },
  { id: 'love', label: 'Love', emoji: '❤️' },
  { id: 'angry', label: 'Angry', emoji: '😠' },
  { id: 'care', label: 'Care', emoji: '🫂' },
  { id: 'cry', label: 'Cry', emoji: '😢' },
  { id: 'laugh', label: 'Laugh', emoji: '😂' },
];
export const replyEmoji = [
  ['😀', 'Smile'],
  ['🙂', 'Happy'],
  ['😂', 'Laugh'],
  ['😍', 'Delighted'],
  ['🤔', 'Thinking'],
  ['😕', 'Confused'],
  ['😮', 'Surprised'],
  ['😢', 'Cry'],
  ['😠', 'Angry'],
  ['🫂', 'Care'],
  ['👏', 'Applause'],
  ['👍', 'Thumbs up'],
  ['👎', 'Thumbs down'],
  ['🫶', 'Heart hands'],
  ['❤️', 'Heart'],
  ['✨', 'Sparkles'],
  ['🎉', 'Celebration'],
  ['🌟', 'Star'],
  ['💡', 'Idea'],
  ['❓', 'Question'],
  ['✅', 'Check'],
  ['🎯', 'Target'],
  ['📚', 'Books'],
  ['✏️', 'Pencil'],
  ['🔍', 'Explore'],
  ['💬', 'Discuss'],
  ['🙌', 'Hooray'],
  ['🤝', 'Teamwork'],
  ['🌱', 'Growth'],
  ['😊', 'Warm smile'],
];
export const boardBackgrounds = [
  { id: 'sand', label: 'Fine sand' },
  { id: 'painted-ocean', label: 'Painted ocean' },
  { id: 'painted-beach', label: 'Painted beach' },
  { id: 'painted-sky', label: 'Painted sky' },
  { id: 'painted-forest', label: 'Painted forest' },
  { id: 'linen', label: 'Ivory linen paper' },
  { id: 'marble', label: 'Quiet marble' },
  { id: 'mint-paper', label: 'Mint paper' },
  { id: 'periwinkle-paper', label: 'Periwinkle paper' },
  { id: 'midnight-slate', label: 'Midnight slate' },
  { id: 'plain', label: 'Plain navy / white' },
  { id: 'bookworms', label: 'Bookworms' },
  { id: 'pencil-constellations', label: 'Pencil Constellations' },
  { id: 'woodland-friends', label: 'Woodland Friends' },
  { id: 'ocean-pals', label: 'Ocean Pals' },
];
export function reactionEntries(post) {
  return Array.isArray(post.reactionEntries)
    ? post.reactionEntries
    : (post.likes || []).map((userId) => ({ userId, type: 'like' }));
}
export function reactionSummary(post, userId) {
  const entries = reactionEntries(post),
    counts = Object.fromEntries(boardReactions.map((r) => [r.id, 0]));
  for (const r of entries) if (r.type in counts) counts[r.type]++;
  return {
    reaction: entries.find((r) => r.userId === userId)?.type || null,
    reactionCounts: counts,
    reactionTotal: entries.length,
  };
}
