import { hasAccountAccess } from './account-access.mjs';
import { readLessonSession } from './lesson-session-state.mjs';
import { cleanBoardLayout } from '../src/board-layouts.mjs';
import {
  publishBoardPlacement,
  sourceLocation,
} from './live-board-placement.mjs';
import { snapshotThumbnail } from '../src/live-board-thumbnail.mjs';
import { templateById } from '../dist/live-board-templates.mjs';
import {
  plotStages,
  cleanStorySettings,
  cleanStoryEvent,
  moveStoryEvent,
  cleanTeams,
  teamFor,
  mayEditEvent,
  contributed,
  captureMountain,
  recordMountainReview,
  rankingEvidence,
  cleanRankingSettings,
  saveRanking,
} from '../src/story-mountain-model.mjs';
import {
  authorColors,
  authorNotes,
  authorAppearance,
} from '../src/board-author-styles.mjs';
import {
  boardReactions,
  boardBackgrounds,
  reactionEntries,
  reactionSummary,
} from '../src/board-reactions.mjs';
import { limitClassAction } from './classes.mjs';
import { validFileBytes } from './notebook-files.mjs';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const issue = (message, status = 400) =>
  Object.assign(Error(message), { status });
const json = (value, status = 200, headers = {}) =>
  Response.json(value, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
const indexKey = (cid) => `class-boards/${cid}/index.json`,
  boardKey = (cid, id) => `class-boards/${cid}/${id}/board.json`,
  assetKey = (cid, id, asset) => `class-boards/${cid}/${id}/images/${asset}`;
const string = (value, max) => {
  if (typeof value !== 'string' || value.trim().length > max)
    throw issue('Shorten the text and try again.');
  return value.trim();
};
function link(value) {
  const text = string(value || '', 1800);
  if (!text) return '';
  let url;
  try {
    url = new URL(text);
  } catch {
    throw issue('Enter a complete https:// link.');
  }
  if (url.protocol !== 'https:' || url.username || url.password)
    throw issue('Use an https:// link without sign-in details.');
  return url.href;
}
async function read(env, key) {
  const object = await env.WORKSHEETS.get(key);
  return object
    ? {
        value: JSON.parse(new TextDecoder().decode(await object.arrayBuffer())),
        etag: object.etag,
      }
    : null;
}
async function put(env, key, value, etag) {
  return env.WORKSHEETS.put(key, JSON.stringify(value), {
    onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
    httpMetadata: { contentType: 'application/json' },
  });
}
async function scopeFor(env, user, cid) {
  if (!hasAccountAccess(user)) throw issue('Please sign in.', 401);
  if (!['teacher', 'student'].includes(user.requestedRole))
    throw issue(
      'Class boards are available to this class’s teachers and students.',
      403,
    );
  const teacher = user.requestedRole === 'teacher';
  const classroom = await env.DB.prepare(
    `SELECT c.id,c.name FROM classes c WHERE c.id=? AND c.deleted_at IS NULL AND ${teacher ? '(c.owner_id=? OR EXISTS(SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=?))' : 'EXISTS(SELECT 1 FROM class_students s JOIN learners l ON l.id=s.learner_id WHERE s.class_id=c.id AND l.user_id=?)'}`,
  )
    .bind(cid, user.id, ...(teacher ? [user.id] : []))
    .first();
  if (!classroom) throw issue('Class board not found.', 404);
  const person = teacher
    ? await env.DB.prepare('SELECT name FROM user WHERE id=?')
        .bind(user.id)
        .first()
    : await env.DB.prepare(
        'SELECT l.id AS learnerId,l.display_name AS name FROM learners l JOIN class_students s ON s.learner_id=l.id WHERE s.class_id=? AND l.user_id=?',
      )
        .bind(cid, user.id)
        .first();
  const roster = teacher
    ? (
        await env.DB.prepare(
          'SELECT l.id,l.display_name AS name,l.user_id AS userId FROM learners l JOIN class_students s ON s.learner_id=l.id WHERE s.class_id=? ORDER BY l.display_name,l.id',
        )
          .bind(cid)
          .all()
      ).results
    : [];
  return {
    teacher,
    classroom,
    roster,
    learnerId: person?.learnerId || '',
    authorName: person?.name || (teacher ? 'Teacher' : 'Student'),
  };
}
function visible(board, scope) {
  if (
    !board ||
    (!scope.teacher &&
      (!board.published || board.archived || board.audience === 'teachers'))
  )
    throw issue('Class board not found.', 404);
  return board;
}
const summary = (b) => ({
  audience: b.audience || 'class',
  template: b.template || 'pinboard',
  lessonId: b.lessonId || '',
  snapshots: (b.snapshots || []).map(({ id, title, createdAt, posts }) => ({
    id,
    title,
    createdAt,
    count: posts.length,
  })),
  id: b.id,
  title: b.title,
  kind: 'board',
  sectionId: 'boards',
  version: b.settingsVersion,
  createdAt: b.createdAt,
  state: b.archived
    ? 'Archived'
    : !b.published
      ? 'Teacher draft'
      : b.audience === 'teachers'
        ? 'Teaching team only'
        : b.open
          ? 'Open to class'
          : 'Read only',
});
function projection(b, scope, user) {
  const canWrite =
    (scope.teacher || (b.published && b.open && !b.archived)) &&
    !b.lessonClosed;
  return {
    audience: b.audience || 'class',
    template: b.template || 'pinboard',
    rankingItems: b.rankingItems || [],
    rankingItemsVersion: b.rankingItemsVersion || 0,
    revealRankings: !!b.revealRankings,
    rankings: (b.rankings || [])
      .filter(
        (r) =>
          scope.teacher || b.revealRankings || r.learnerId === scope.learnerId,
      )
      .map(({ authorId, ...r }) => ({
        ...r,
        appearance: authorAppearance(b, authorId),
        own: r.learnerId === scope.learnerId,
      })),
    ownLearnerId: scope.learnerId || '',
    ownName: scope.authorName,
    sectionLabels: b.sectionLabels || {},
    ownAppearance: authorAppearance(b, user.id),
    bookTitle: b.bookTitle || '',
    pypTheme: b.pypTheme || '',
    lessonId: b.lessonId || '',
    standards: b.standards || [],
    exitQuestion: b.exitQuestion ?? 'Which event is the climax, and why?',
    teamMode: b.teamMode || 'individual',
    teams: (b.teams || []).map(({ id, name, color, members }) => ({
      id,
      name,
      color,
      count: members.length,
      ...(scope.teacher ? { members } : {}),
    })),
    teamsVersion: b.teamsVersion || 0,
    snapshots: (b.snapshots || []).map(({ id, title, createdAt, posts }) => ({
      id,
      title,
      createdAt,
      count: posts.length,
    })),
    ...(scope.teacher
      ? {
          roster: scope.roster.map(({ id, name, userId }) => ({
            id,
            name,
            appearance: authorAppearance(b, userId || 'learner:' + id),
          })),
          reviews: b.reviews || [],
          reflections: b.reflections || [],
        }
      : {
          reviews: (b.reviews || [])
            .filter((r) => r.learnerId === scope.learnerId && r.published)
            .map((r) => ({ published: r.published })),
          reflections: (b.reflections || []).filter(
            (r) => r.learnerId === scope.learnerId,
          ),
        }),
    closedSnapshotId: b.closedSnapshotId || '',
    id: b.id,
    title: b.title,
    prompt: b.prompt,
    layout: cleanBoardLayout(b.layout, b.template),
    published: b.published,
    open: b.open,
    archived: b.archived,
    replies: b.replies,
    reactions: b.reactions,
    background: b.background || 'plain',
    backgroundImageId: b.backgroundImageId || '',
    settingsVersion: b.settingsVersion,
    revision: b.revision,
    createdAt: b.createdAt,
    className: scope.classroom.name,
    canWrite: canWrite && !b.archived,
    posts: [
      ...b.posts,
      ...rankingEvidence(b).filter(
        (p) =>
          scope.teacher || b.revealRankings || p.learnerId === scope.learnerId,
      ),
    ]
      .filter((p) => !p.deleted || scope.teacher || p.authorId === user.id)
      .map((p) => ({
        stage: p.stage || 'exposition',
        position: p.position ?? p.createdAt,
        evidence: p.evidence || '',
        reference: p.reference || '',
        reasoning: p.reasoning || '',
        character: p.character || '',
        teamId: teamFor(b, p.learnerId)?.id || '',
        editable: mayEditEvent(b, p, scope, user),
        ...(scope.teacher
          ? {
              learnerId: p.learnerId,
              contributorIds: (p.contributors || []).map((c) => c.learnerId),
            }
          : {}),
        contributors: (p.contributors || []).map((c) => ({ name: c.name })),
        id: p.id,
        title: p.title,
        text: p.text,
        url: p.url,
        imageId: p.imageId,
        authorName: p.authorName,
        appearance: authorAppearance(b, p.authorId),
        teacher: p.teacher,
        own: p.authorId === user.id,
        version: p.version,
        pinned: p.pinned,
        deleted: p.deleted,
        moderated: p.moderated || false,
        teacherEdited: p.teacherEdited || false,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        ...reactionSummary(p, user.id),
        likes: reactionEntries(p).length,
        liked: reactionEntries(p).some((r) => r.userId === user.id),
        comments: p.comments
          .filter((c) => !c.deleted || scope.teacher || c.authorId === user.id)
          .map((c) => ({
            id: c.id,
            text: c.text,
            authorName: c.authorName,
            appearance: authorAppearance(b, c.authorId),
            teacher: c.teacher,
            own: c.authorId === user.id,
            deleted: c.deleted,
            moderated: c.moderated || false,
            createdAt: c.createdAt,
            version: c.version,
          })),
      })),
  };
}
async function bodyJSON(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json'))
    throw issue('Expected JSON.');
  const bytes = await readBytes(request, 24000);
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (!body || Array.isArray(body) || typeof body !== 'object') throw Error();
    return body;
  } catch {
    throw issue('Invalid request.');
  }
}
async function readBytes(request, max) {
  const reader = request.body?.getReader();
  if (!reader) throw issue('Choose content to send.');
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw issue('This upload is too large.', 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  return bytes;
}
function editGate(b, scope) {
  if (b.archived) throw issue('Restore this board before making changes.', 409);
  if (!scope.teacher && (!b.published || !b.open))
    throw issue('Your teacher has closed posting on this board.', 409);
}
function freezeBoard(b, input) {
  if (b.snapshots?.some((s) => s.id === input.requestId)) {
    b.closedSnapshotId = input.requestId;
    return;
  }
  if ((b.snapshots?.length || 0) >= 50)
    throw issue(
      'This board has fifty saved versions. Create a new board to continue.',
    );
  b.snapshots ||= [];
  b.snapshots.push(captureMountain(b, input));
  b.closedSnapshotId = input.requestId;
}
function mutate(b, input, scope, user) {
  const key = user.id + ':' + input.requestId;
  if (b.operations.includes(key)) return false;
  const action = input.action;
  const teacherOnly = () => {
    if (!scope.teacher)
      throw issue('Only teachers can change board settings.', 403);
  };
  if (action === 'settings') {
    teacherOnly();
    if (input.settingsVersion !== b.settingsVersion)
      throw issue(
        'Board settings changed. Refresh and review them before saving.',
        409,
      );
    const wasOpen = b.open;
    const title = string(input.title, 120),
      prompt = string(input.prompt || '', 4000);
    if (!title) throw issue('Enter a board title.');
    if (
      ['open', 'published', 'archived', 'replies', 'reactions'].some(
        (k) => typeof input[k] !== 'boolean',
      )
    )
      throw issue('Choose valid board settings.');
    if (b.published && !input.published)
      throw issue('Use Archive to hide a published board.');
    if (input.open && (!input.published || input.archived))
      throw issue('Only a published, active board can accept posts.');
    if (!!templateById(b.template))
      Object.assign(
        b,
        cleanStorySettings({ ...b, ...input }, b.template),
        cleanRankingSettings(b, input),
      );
    const background = input.background ?? b.background ?? 'plain';
    if (!boardBackgrounds.some((item) => item.id === background))
      throw issue('Choose a valid background.');
    const backgroundImageId =
      input.backgroundImageId ?? b.backgroundImageId ?? '';
    if (
      typeof backgroundImageId !== 'string' ||
      (backgroundImageId &&
        (!UUID.test(backgroundImageId) ||
          !b.assets.some(
            (a) =>
              a.id === backgroundImageId &&
              a.authorId !== undefined &&
              scope.teacher,
          )))
    )
      throw issue('Upload a background image to this board first.');
    Object.assign(b, {
      title,
      prompt,
      background,
      backgroundImageId,
      layout: cleanBoardLayout(input.layout ?? b.layout, b.template),
      open: input.open,
      published: input.published,
      archived: input.archived,
      replies: input.replies,
      reactions: input.reactions,
      settingsVersion: b.settingsVersion + 1,
    });
    if (wasOpen && !b.open && b.published && !b.archived) {
      if (templateById(b.template)?.layout === 'ranking' && !b.revealRankings)
        throw issue('Reveal rankings before saving the final shared board.');
      freezeBoard(b, input);
    }
  } else if (
    [
      'teams',
      'snapshot',
      'reflection',
      'save-review',
      'publish-review',
      'save-ranking',
    ].includes(action)
  ) {
    if (input.action !== 'snapshot' && !templateById(b.template))
      throw issue('This action is for registered activities.');
    if (action === 'save-ranking') {
      editGate(b, scope);
      saveRanking(b, input, scope, user);
    } else if (action === 'reflection') {
      editGate(b, scope);
      if (scope.teacher || !scope.learnerId)
        throw issue(
          'Choose a student account for an individual response.',
          403,
        );
      b.reflections ||= [];
      const row = b.reflections.find((r) => r.learnerId === scope.learnerId);
      if (input.version !== (row?.version || 0))
        throw issue(
          'Your exit response changed. Reload it before saving.',
          409,
        );
      b.reflections = b.reflections.filter(
        (r) => r.learnerId !== scope.learnerId,
      );
      b.reflections.push({
        learnerId: scope.learnerId,
        answer: string(input.answer || '', 2400),
        version: (row?.version || 0) + 1,
        updatedAt: Date.now(),
      });
    } else {
      teacherOnly();
      if (b.archived)
        throw issue('Restore the board before making changes.', 409);
      if (action === 'teams') {
        if (input.teamsVersion !== (b.teamsVersion || 0))
          throw issue('Teams changed. Refresh before saving.', 409);
        Object.assign(b, cleanTeams(input, scope.roster));
        b.teamsVersion = (b.teamsVersion || 0) + 1;
      } else if (action === 'snapshot') {
        if (templateById(b.template)?.layout === 'ranking' && !b.revealRankings)
          throw issue(
            'Reveal rankings to the class before saving a shared activity snapshot.',
          );
        if (!b.published)
          throw issue('Open the activity to the class before ending it.');
        if (b.snapshots?.some((s) => s.id === input.requestId)) return false;
        freezeBoard(b, input);
        b.open = false;
        b.settingsVersion++;
      } else {
        if (b.audience === 'teachers')
          throw issue('Student assessments belong to class activities.');
        recordMountainReview(b, input, scope);
      }
    }
  } else if (action === 'asset') {
    editGate(b, scope);
    if (b.assets.length >= 300)
      throw issue('This board has reached its image limit.');
    if (!b.assets.some((a) => a.id === input.asset.id))
      b.assets.push({ ...input.asset, authorId: user.id });
  } else if (['post', 'edit'].includes(action)) {
    editGate(b, scope);
    if (templateById(b.template)?.layout === 'ranking')
      throw issue('Use your personal ranking column.');
    const title = string(input.title || '', 160),
      text = string(input.text || '', 4000),
      url = link(input.url),
      imageId = input.imageId || '';
    if (!title && !text && !url && !imageId)
      throw issue('Add text, a link, or an image.');
    if (
      imageId &&
      (!UUID.test(imageId) ||
        !b.assets.some(
          (a) => a.id === imageId && (scope.teacher || a.authorId === user.id),
        ))
    )
      throw issue('Upload an image for this post first.');
    if (action === 'post') {
      const existing = b.posts.find((p) => p.id === input.requestId);
      if (existing) {
        if (existing.authorId === user.id) return false;
        throw issue('Choose a new post identifier.', 409);
      }
      if (b.posts.length >= 300)
        throw issue('This board has reached its 300-post limit.');
      b.posts.push({
        id: input.requestId,
        title,
        text,
        url,
        imageId,
        authorId: user.id,
        authorName: scope.authorName,
        teacher: scope.teacher,
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        deleted: false,
        pinned: false,
        likes: [],
        comments: [],
        ...(!!templateById(b.template)
          ? {
              ...cleanStoryEvent(input, {}, b.template),
              learnerId: scope.learnerId || '',
              contributors: scope.learnerId
                ? [{ learnerId: scope.learnerId, name: scope.authorName }]
                : [],
              position:
                Math.max(
                  0,
                  ...b.posts
                    .filter(
                      (p) =>
                        (p.stage || 'exposition') ===
                        (input.stage ||
                          templateById(b.template)?.sections[0].id ||
                          'exposition'),
                    )
                    .map((p) => p.position ?? p.createdAt),
                ) + 1024,
            }
          : {}),
      });
    } else {
      const p = b.posts.find((p) => p.id === input.postId);
      if (!p || p.deleted) throw issue('Post not found.', 404);
      if (!mayEditEvent(b, p, scope, user))
        throw issue('You can edit only your own or shared-team posts.', 403);
      if (p.version !== input.version)
        throw issue('This post changed. Reopen it before editing.', 409);
      if (!!templateById(b.template)) {
        const next = cleanStoryEvent(input, p, b.template);
        if (next.stage !== p.stage)
          p.position =
            Math.max(
              0,
              ...b.posts
                .filter((q) => q.stage === next.stage)
                .map((q) => q.position ?? q.createdAt),
            ) + 1024;
        Object.assign(p, next);
        if (
          scope.learnerId &&
          !p.contributors?.some((c) => c.learnerId === scope.learnerId)
        )
          p.contributors = [
            ...(p.contributors || []),
            { learnerId: scope.learnerId, name: scope.authorName },
          ];
      }
      Object.assign(p, {
        title,
        text,
        url,
        imageId,
        teacherEdited:
          p.teacherEdited || (scope.teacher && p.authorId !== user.id),
        version: p.version + 1,
        updatedAt: Date.now(),
      });
    }
  } else {
    editGate(b, scope);
    const p = b.posts.find((p) => p.id === input.postId);
    if (!p) throw issue('Post not found.', 404);
    if (action === 'delete' || action === 'restore') {
      if (!scope.teacher && p.authorId !== user.id)
        throw issue('You can remove only your own posts.', 403);
      if (p.version !== input.version)
        throw issue('This post changed. Refresh before continuing.', 409);
      if (action === 'restore' && !scope.teacher && p.moderated)
        throw issue('Only your teacher can restore a moderated post.', 403);
      p.deleted = action === 'delete';
      p.moderated =
        action === 'delete' && scope.teacher && p.authorId !== user.id;
      p.version++;
    } else if (action === 'pin') {
      teacherOnly();
      if (p.deleted) throw issue('Restore this post first.', 409);
      if (typeof input.pinned !== 'boolean')
        throw issue('Choose a valid pin action.');
      p.pinned = input.pinned;
      p.version++;
    } else if (action === 'move-event') {
      if (!templateById(b.template) || p.deleted)
        throw issue('Plot event not found.', 404);
      if (!mayEditEvent(b, p, scope, user))
        throw issue('Move only your own or shared-team events.', 403);
      if (p.version !== input.version)
        throw issue('This event changed. Refresh before moving it.', 409);
      moveStoryEvent(b, p, input);
      if (
        scope.learnerId &&
        !p.contributors?.some((c) => c.learnerId === scope.learnerId)
      )
        p.contributors = [
          ...(p.contributors || []),
          { learnerId: scope.learnerId, name: scope.authorName },
        ];
    } else if (action === 'author-style') {
      teacherOnly();
      if (p.deleted) throw issue('Restore this post first.', 409);
      const current = authorAppearance(b, p.authorId);
      if (input.styleVersion !== current.version)
        throw issue(
          'This author’s appearance changed. Refresh and choose again.',
          409,
        );
      if (
        (input.color !== 'auto' &&
          !authorColors.some((c) => c.id === input.color)) ||
        (input.note !== 'auto' && !authorNotes.some((n) => n.id === input.note))
      )
        throw issue('Choose a valid note colour and style.');
      b.authorStyles = (b.authorStyles || []).filter(
        (style) => style.authorId !== p.authorId,
      );
      b.authorStyles.push({
        authorId: p.authorId,
        color: input.color,
        note: input.note,
        version: current.version + 1,
      });
    } else if (action === 'react') {
      if (p.deleted) throw issue('Post not found.', 404);
      if (!b.reactions) throw issue('Reactions are turned off.', 409);
      const type = Object.hasOwn(input, 'reaction')
        ? input.reaction
        : typeof input.liked === 'boolean'
          ? input.liked
            ? 'like'
            : null
          : undefined;
      if (type !== null && !boardReactions.some((r) => r.id === type))
        throw issue('Choose a valid reaction.');
      const entries = reactionEntries(p).filter((r) => r.userId !== user.id);
      if (type !== null) {
        if (entries.length >= 500)
          throw issue('This post has reached its reaction limit.');
        entries.push({ userId: user.id, type });
      }
      p.reactionEntries = entries;
      p.likes = entries.filter((r) => r.type === 'like').map((r) => r.userId);
    } else if (action === 'comment') {
      if (p.deleted) throw issue('Post not found.', 404);
      if (!b.replies) throw issue('Replies are turned off.', 409);
      const existing = p.comments.find((c) => c.id === input.requestId);
      if (existing) {
        if (existing.authorId === user.id) return false;
        throw issue('Choose a new reply identifier.', 409);
      }
      const text = string(input.text || '', 1200);
      if (!text) throw issue('Write a reply.');
      if (
        p.comments.length >= 100 ||
        b.posts.reduce((n, p) => n + p.comments.length, 0) >= 2000
      )
        throw issue('This board has reached its reply limit.');
      p.comments.push({
        id: input.requestId,
        text,
        authorId: user.id,
        authorName: scope.authorName,
        teacher: scope.teacher,
        createdAt: Date.now(),
        deleted: false,
        version: 1,
      });
    } else if (action === 'delete-comment' || action === 'restore-comment') {
      const c = p.comments.find((c) => c.id === input.commentId);
      if (!c) throw issue('Reply not found.', 404);
      if (!scope.teacher && c.authorId !== user.id)
        throw issue('You can remove only your own replies.', 403);
      if (c.version !== input.version)
        throw issue('This reply changed. Refresh before continuing.', 409);
      if (action === 'restore-comment' && !scope.teacher && c.moderated)
        throw issue('Only your teacher can restore a moderated reply.', 403);
      c.deleted = action === 'delete-comment';
      c.moderated =
        action === 'delete-comment' && scope.teacher && c.authorId !== user.id;
      c.version++;
    } else throw issue('Choose a valid board action.');
  }
  b.revision++;
  b.operations = [...b.operations, key].slice(-500);
  return true;
}
async function change(env, user, cid, id, input) {
  for (let n = 0; n < 5; n++) {
    const scope = await scopeFor(env, user, cid),
      stored = await read(env, boardKey(cid, id));
    const board = visible(stored?.value, scope);
    if (scope.teacher && input.action === 'settings') {
      const location = await sourceLocation(
        env,
        user,
        cid,
        board,
        input.open ? input.sourcePageId || '' : '',
      );
      if (input.open && location.sourcePageId)
        board.sourcePageId = location.sourcePageId;
      if (!board.lessonId && !input.lessonId && location.lessonId)
        input = { ...input, lessonId: location.lessonId };
    }
    const session = (
      await readLessonSession(env, cid, input.lessonId || board.lessonId)
    )?.value;
    if (
      session &&
      session.phase !== 'running' &&
      (!scope.teacher ||
        (input.action === 'settings' &&
          input.open &&
          (session.phase === 'ended' || !board.open)))
    )
      throw issue(
        'This lesson has ended. Start the lesson again before reopening its boards.',
        409,
      );
    if (input.action === 'settings' && input.lessonId) {
      const row = await env.DB.prepare(
        'SELECT content FROM course_overviews WHERE class_id=?',
      )
        .bind(cid)
        .first();
      const course = row?.content ? JSON.parse(row.content) : null;
      if (
        !course?.lessons?.some(
          (l, i) => (l.id || 'legacy-' + (i + 1)) === input.lessonId,
        )
      )
        throw issue('Choose a lesson from this class’s course overview.');
    }
    if (!mutate(board, input, scope, user)) return { board, scope };
    await scopeFor(env, user, cid);
    if ((await put(env, boardKey(cid, id), board, stored.etag)) !== null)
      return { board, scope };
  }
  throw issue(
    'Another post is saving. Your draft is still here; try again.',
    409,
  );
}
export async function handleClassBoards(request, env, user) {
  try {
    if (!hasAccountAccess(user)) throw issue('Please sign in.', 401);
    if (!env.WORKSHEETS)
      throw issue('Class board storage is temporarily unavailable.', 503);
    const url = new URL(request.url),
      [area, cid, id, kind, assetId, ...extra] = url.pathname
        .slice('/api/class-boards/'.length)
        .split('/')
        .filter(Boolean);
    if (
      area !== 'classes' ||
      !UUID.test(cid || '') ||
      (id && !UUID.test(id) && !['context', 'evidence'].includes(id)) ||
      extra.length
    )
      throw issue('Class board not found.', 404);
    const scope = await scopeFor(env, user, cid);
    if (id === 'context' && request.method === 'GET') {
      if (!scope.teacher) throw issue('Teacher access required.', 403);
      const row = await env.DB.prepare(
          'SELECT content FROM course_overviews WHERE class_id=?',
        )
          .bind(cid)
          .first(),
        course = row?.content ? JSON.parse(row.content) : null;
      return json({
        roster: scope.roster.map(({ id, name }) => ({ id, name })),
        lessons: (course?.lessons || []).map((l, i) => ({
          id: l.id || 'legacy-' + (i + 1),
          title: l.title || 'Lesson ' + (i + 1),
        })),
        assessment: course?.assessment || null,
      });
    }
    if (id === 'evidence' && request.method === 'GET') {
      if (!scope.teacher) throw issue('Teacher access required.', 403);
      const manifest = await read(env, indexKey(cid)),
        rows = await Promise.all(
          (manifest?.value.ids || []).map((id) => read(env, boardKey(cid, id))),
        );
      return json({
        records: rows.filter(Boolean).flatMap(({ value: b }) =>
          (b.reviews || [])
            .filter(
              (r) =>
                r.published && scope.roster.some((s) => s.id === r.learnerId),
            )
            .map((r) => ({
              boardId: b.id,
              learnerId: r.learnerId,
              ...r.published,
            })),
        ),
      });
    }
    if (!id && request.method === 'GET') {
      const manifest = await read(env, indexKey(cid));
      const stored = await Promise.all(
        (manifest?.value.ids || []).map((id) => read(env, boardKey(cid, id))),
      );
      const boards = stored
        .filter(Boolean)
        .map((r) => ({
          ...r.value,
          lessonId:
            r.value.lessonId ||
            manifest?.value.shared?.find((p) => p.boardId === r.value.id)
              ?.lessonId ||
            '',
        }))
        .filter(
          (b) =>
            scope.teacher ||
            (b.published && !b.archived && b.audience !== 'teachers'),
        );
      return json({
        userId: user.id,
        role: user.requestedRole,
        learnerName: 'Live Boards',
        classBoards: true,
        sections: [{ id: 'boards', title: 'Shared boards', automatic: true }],
        pages: boards.map(summary),
      });
    }
    if (request.method === 'GET' && id) {
      const stored = await read(env, boardKey(cid, id)),
        b = visible(stored?.value, scope);
      if (kind === 'images' && UUID.test(assetId || '')) {
        const asset = b.assets.find((a) => a.id === assetId),
          post = b.posts.find(
            (p) =>
              p.imageId === assetId &&
              (!p.deleted || scope.teacher || p.authorId === user.id),
          );
        if (
          !asset ||
          (!post &&
            b.backgroundImageId !== assetId &&
            !b.snapshots?.some(
              (s) =>
                s.backgroundImageId === assetId ||
                s.posts.some((p) => p.imageId === assetId),
            ) &&
            asset.authorId !== user.id &&
            !scope.teacher)
        )
          throw issue('Image not found.', 404);
        const object = await env.WORKSHEETS.get(assetKey(cid, id, assetId));
        if (!object) throw issue('Image not found.', 404);
        return new Response(object.body, {
          headers: {
            'Content-Type': asset.mime,
            'Content-Disposition': 'inline; filename="board-image"',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "sandbox; default-src 'none'",
          },
        });
      }
      if (kind === 'thumbnail' && UUID.test(assetId || '')) {
        const snapshot = b.snapshots?.find((s) => s.id === assetId);
        if (!snapshot) throw issue('Snapshot not found.', 404);
        return new Response(snapshotThumbnail(snapshot), {
          headers: {
            'Content-Type': 'image/svg+xml',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy':
              "sandbox; default-src 'none'; style-src 'unsafe-inline'",
          },
        });
      }
      if (kind === 'snapshots' && UUID.test(assetId || '')) {
        const snapshot = b.snapshots?.find((s) => s.id === assetId);
        if (!snapshot) throw issue('Snapshot not found.', 404);
        return json({ snapshot, userId: user.id, teacher: scope.teacher });
      }
      if (kind) throw issue('Not found.', 404);
      if (scope.teacher && b.published && !b.archived)
        await publishBoardPlacement(env, user, cid, b, scope.roster, {
          onlyIfMissing: true,
        });
      const identity = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(user.id + ':' + user.requestedRole),
        ),
        tag =
          '"' +
          stored.etag +
          '-' +
          [...new Uint8Array(identity)]
            .slice(0, 8)
            .map((v) => v.toString(16).padStart(2, '0'))
            .join('') +
          '"';
      if (request.headers.get('If-None-Match') === tag)
        return new Response(null, {
          status: 304,
          headers: { ETag: tag, 'Cache-Control': 'no-store' },
        });
      return json(
        {
          board: projection(b, scope, user),
          userId: user.id,
          teacher: scope.teacher,
        },
        200,
        { ETag: tag },
      );
    }
    if (request.method !== 'POST') throw issue('Not found.', 404);
    if (
      request.headers.get('Origin') !== env.APP_ORIGIN ||
      request.headers.get('Sec-Fetch-Site') === 'cross-site'
    )
      throw issue('Invalid origin.', 403);
    if (id && kind === 'images' && UUID.test(assetId || '')) {
      if (request.headers.get('X-Expected-User') !== user.id)
        throw issue('Your account changed. Reload the notebook.', 401);
      if (!(await limitClassAction(env, user.id, 'class-board-image', 20)))
        throw issue('Please wait before uploading more images.', 429);
      const stored = await read(env, boardKey(cid, id)),
        b = visible(stored?.value, scope);
      editGate(b, scope);
      const existing = b.assets.find((a) => a.id === assetId);
      if (existing) {
        if (existing.authorId !== user.id)
          throw issue('Choose a new image.', 409);
        return json({ id: assetId, userId: user.id });
      }
      const mime = request.headers.get('Content-Type'),
        ext = {
          'image/png': 'png',
          'image/jpeg': 'jpg',
          'image/webp': 'webp',
          'image/gif': 'gif',
        }[mime];
      if (!ext) throw issue('Choose a PNG, JPEG, GIF, or WebP image.');
      const bytes = await readBytes(request, 5 * 1024 * 1024);
      if (!validFileBytes(bytes, ext))
        throw issue('This is not a valid image.');
      await env.WORKSHEETS.put(assetKey(cid, id, assetId), bytes, {
        onlyIf: { etagDoesNotMatch: '*' },
        httpMetadata: { contentType: mime },
      });
      await change(env, user, cid, id, {
        action: 'asset',
        requestId: assetId,
        asset: { id: assetId, mime, size: bytes.length },
      });
      return json({ id: assetId, userId: user.id }, 201);
    }
    if (kind) throw issue('Not found.', 404);
    if (!(await limitClassAction(env, user.id, 'class-board-action', 240)))
      throw issue('Please wait before posting again.', 429);
    const input = await bodyJSON(request);
    if (input.expectedUserId !== user.id)
      throw issue('Your account changed. Reload the notebook.', 401);
    if (!UUID.test(input.requestId || ''))
      throw issue('Refresh the notebook and try again.');
    if (input.action === 'asset')
      throw issue('Use the image upload control.', 400);
    if (!id && input.action === 'create') {
      if (!scope.teacher)
        throw issue('Only teachers can create shared boards.', 403);
      const template = input.template || 'pinboard';
      if (template !== 'pinboard' && !templateById(template))
        throw issue('Choose a valid board template.');
      const title = string(
          input.title || templateById(template)?.name || 'Untitled board',
          120,
        ),
        prompt = string(input.prompt || '', 4000);
      if (!title) throw issue('Enter a board title.');
      const boardId = input.requestId;
      const previous = await read(env, boardKey(cid, boardId));
      if (previous && previous.value.authorId !== user.id)
        throw issue('Choose a new board.', 409);
      const manifestBefore = await read(env, indexKey(cid));
      if (
        !manifestBefore?.value.ids.includes(boardId) &&
        (manifestBefore?.value.ids.length || 0) >= 40
      )
        throw issue('This class has reached its 40-board limit.');
      if (!previous)
        await put(
          env,
          boardKey(cid, boardId),
          {
            id: boardId,
            template,
            audience: templateById(template)?.audience || 'class',
            ...(templateById(template)
              ? {
                  rankingItems: templateById(template).items.map((text, i) => ({
                    id: 'item-' + (i + 1),
                    text,
                  })),
                  rankingItemsVersion: 0,
                  rankings: [],
                  revealRankings: false,
                  bookTitle: '',
                  pypTheme: '',
                  lessonId: '',
                  exitQuestion:
                    template === 'story-mountain'
                      ? 'Which event is the climax, and why?'
                      : 'What changed in your understanding, and what evidence supports it?',
                  standards: [],
                  teams: [],
                  teamMode: 'individual',
                  teamsVersion: 0,
                  snapshots: [],
                  reviews: [],
                  reflections: [],
                  sectionLabels: cleanStorySettings(
                    { standards: [], sectionLabels: input.sectionLabels },
                    template,
                  ).sectionLabels,
                }
              : {}),
            title,
            prompt,
            layout: cleanBoardLayout(input.layout, template),
            background: boardBackgrounds.some(
              (item) => item.id === input.background,
            )
              ? input.background
              : 'plain',
            createdAt: Date.now(),
            authorId: user.id,
            published: false,
            open: false,
            archived: false,
            replies: input.replies !== false,
            reactions: input.reactions !== false,
            settingsVersion: 1,
            revision: 1,
            posts: [],
            assets: [],
            operations: [],
          },
          null,
        );
      for (let n = 0; n < 5; n++) {
        const manifest = (await read(env, indexKey(cid))) || {
          value: { ids: [] },
          etag: null,
        };
        if (manifest.value.ids.includes(boardId))
          return json({ id: boardId, userId: user.id });
        if (manifest.value.ids.length >= 40)
          throw issue('This class has reached its 40-board limit.');
        manifest.value.ids.push(boardId);
        await scopeFor(env, user, cid);
        if (
          (await put(env, indexKey(cid), manifest.value, manifest.etag)) !==
          null
        )
          return json({ id: boardId, userId: user.id }, 201);
      }
      throw issue('Another board is being created. Try again.', 409);
    }
    if (!id) throw issue('Not found.', 404);
    if (input.action === 'sync-notebooks') {
      if (!scope.teacher) throw issue('Only teachers can share boards.', 403);
      const stored = await read(env, boardKey(cid, id)),
        b = visible(stored?.value, scope);
      if (!b.published || b.archived)
        throw issue('Open the board before syncing student notebooks.');
      const placement = await publishBoardPlacement(
        env,
        user,
        cid,
        b,
        scope.roster,
      );
      return json({
        board: projection(b, scope, user),
        userId: user.id,
        teacher: true,
        placement,
      });
    }
    const result = await change(env, user, cid, id, input);
    const placement = ['settings', 'snapshot'].includes(input.action)
      ? await publishBoardPlacement(
          env,
          user,
          cid,
          result.board,
          result.scope.roster,
        )
      : null;
    return json({
      placement,
      board: projection(result.board, result.scope, user),
      userId: user.id,
      teacher: result.scope.teacher,
    });
  } catch (error) {
    return json(
      { message: error.message || 'Class boards are temporarily unavailable.' },
      error.status || 500,
    );
  }
}
