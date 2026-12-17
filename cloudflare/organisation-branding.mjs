import { hasAccountAccess } from './account-access.mjs';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const colour = /^#[a-fA-F0-9]{6}$/;
const fields = `o.id AS organisationId,o.name,b.enabled,b.display_name AS displayName,b.primary_colour AS primaryColour,b.accent_colour AS accentColour,b.default_mode AS defaultMode,b.revision,b.logo IS NOT NULL AS hasLogo,b.icon IS NOT NULL AS hasIcon`;
const rows = async (q) => (await q.all()).results || [];
function publicBrand(b) {
  return {
    enabled: !!b?.enabled,
    organisationId: b.organisationId,
    displayName: b.displayName || b.name,
    primaryColour: b.primaryColour || '#246B56',
    accentColour: b.accentColour || '#C7A34D',
    defaultMode: b.defaultMode || 'light',
    revision: b.revision || 0,
    logoUrl:
      b.enabled && b.hasLogo
        ? `/api/organisation-branding/${b.organisationId}/logo?v=${b.revision}`
        : '',
    iconUrl:
      b.enabled && b.hasIcon
        ? `/api/organisation-branding/${b.organisationId}/icon?v=${b.revision}`
        : '',
  };
}
export async function organisationBranding(env, id) {
  const record = await env.DB.prepare(
    `SELECT ${fields} FROM organisations o LEFT JOIN organisation_branding b ON b.organisation_id=o.id WHERE o.id=?`,
  )
    .bind(id)
    .first();
  return record ? publicBrand(record) : null;
}

// Only normalised raster PNGs are stored. Strip ancillary chunks (metadata,
// colour profiles, comments); never serve arbitrary SVG or source uploads.
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function cleanBrandPNG(encoded, { icon = false } = {}) {
  if (
    typeof encoded !== 'string' ||
    encoded.length > 560000 ||
    encoded.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)
  )
    throw Error('Invalid PNG');
  const raw = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  if (
    raw.length > 420000 ||
    raw.length < 57 ||
    !signature.every((n, i) => n === raw[i])
  )
    throw Error('Invalid PNG');
  const view = new DataView(raw.buffer),
    parts = [raw.slice(0, 8)];
  let offset = 8,
    header = false,
    ended = false,
    image = false,
    dataEnded = false;
  while (offset + 12 <= raw.length) {
    const length = view.getUint32(offset),
      end = offset + 12 + length;
    if (end > raw.length) throw Error('Invalid PNG');
    const type = String.fromCharCode(...raw.slice(offset + 4, offset + 8));
    if (
      !/^[A-Za-z]{4}$/.test(type) ||
      crc32(raw.slice(offset + 4, offset + 8 + length)) !==
        view.getUint32(offset + 8 + length)
    )
      throw Error('Invalid PNG');
    if (!header && type !== 'IHDR') throw Error('Invalid PNG');
    if (type === 'IHDR') {
      if (header || length !== 13) throw Error('Invalid PNG');
      header = true;
      const width = view.getUint32(offset + 8),
        height = view.getUint32(offset + 12);
      if (
        width < 1 ||
        height < 1 ||
        width > 1200 ||
        height > 600 ||
        raw[offset + 16] !== 8 ||
        ![2, 6].includes(raw[offset + 17]) ||
        raw[offset + 18] ||
        raw[offset + 19] ||
        raw[offset + 20]
      )
        throw Error('Invalid PNG');
      if (icon && (width !== height || width > 256))
        throw Error('Invalid icon');
    } else if (type === 'IDAT') {
      if (dataEnded) throw Error('Invalid PNG');
      image = true;
    } else if (type === 'IEND') {
      if (length || !image || end !== raw.length) throw Error('Invalid PNG');
      ended = true;
    } else {
      if (image) dataEnded = true;
      if (type[0] === type[0].toUpperCase()) throw Error('Invalid PNG');
    }
    if (['IHDR', 'IDAT', 'IEND'].includes(type))
      parts.push(raw.slice(offset, end));
    offset = end;
    if (ended) break;
  }
  if (!ended) throw Error('Invalid PNG');
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}

// The caller has already checked organisation admin membership and CSRF.
export async function saveOrganisationBranding(
  env,
  org,
  user,
  input,
  { json, fail },
) {
  const allowed = new Set([
    'displayName',
    'primaryColour',
    'accentColour',
    'revision',
    'logo',
    'removeLogo',
    'icon',
    'removeIcon',
    'defaultMode',
  ]);
  if (
    Object.keys(input).some((k) => !allowed.has(k)) ||
    typeof input.displayName !== 'string' ||
    !input.displayName.trim() ||
    input.displayName.trim().length > 100 ||
    // eslint-disable-next-line no-control-regex -- rejects or strips control characters on purpose
    /[\u0000-\u001f\u007f]/.test(input.displayName) ||
    !colour.test(input.primaryColour || '') ||
    !colour.test(input.accentColour || '') ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    !['light', 'dark'].includes(input.defaultMode || 'light') ||
    (input.removeLogo !== undefined && typeof input.removeLogo !== 'boolean') ||
    (input.removeLogo && input.logo !== undefined)
  )
    return fail('Enter a school name and valid colours.', 400, 'INVALID_INPUT');
  const current = await organisationBranding(env, org);
  if (!current?.enabled)
    return fail(
      'Custom branding is not enabled for this organisation.',
      403,
      'FEATURE_DISABLED',
    );
  if (
    (input.removeIcon !== undefined && typeof input.removeIcon !== 'boolean') ||
    (input.removeIcon && input.icon !== undefined)
  )
    return fail(
      'Choose an icon or remove it, then save.',
      400,
      'INVALID_INPUT',
    );
  let logo, icon;
  try {
    if (input.logo !== undefined) logo = cleanBrandPNG(input.logo);
    if (input.icon !== undefined)
      icon = cleanBrandPNG(input.icon, { icon: true });
  } catch {
    return fail(
      'Choose a PNG, JPG or WebP logo and try again.',
      400,
      'INVALID_LOGO',
    );
  }
  const now = Date.now(),
    replace = logo !== undefined || input.removeLogo,
    replaceIcon = icon !== undefined || input.removeIcon;
  const changed = await env.DB.prepare(
    `UPDATE organisation_branding SET display_name=?,primary_colour=?,accent_colour=?,default_mode=?,logo=CASE WHEN ? THEN ? ELSE logo END,icon=CASE WHEN ? THEN ? ELSE icon END,revision=revision+1,updated_at=?,updated_by=? WHERE organisation_id=? AND enabled=1 AND revision=? RETURNING revision`,
  )
    .bind(
      input.displayName.trim(),
      input.primaryColour.toUpperCase(),
      input.accentColour.toUpperCase(),
      input.defaultMode || 'light',
      replace ? 1 : 0,
      logo?.buffer || null,
      replaceIcon ? 1 : 0,
      icon?.buffer || null,
      now,
      user.id,
      org,
      input.revision,
    )
    .first();
  if (!changed)
    return fail(
      'Branding changed in another window. Reload before saving again.',
      409,
      'BRANDING_CHANGED',
    );
  await env.DB.prepare(
    'INSERT INTO organisation_audit(id,organisation_id,actor_id,action,subject,created_at) VALUES(?,?,?,?,?,?)',
  )
    .bind(
      crypto.randomUUID(),
      org,
      user.id,
      'Branding updated',
      input.displayName.trim(),
      now,
    )
    .run();
  return json({ branding: await organisationBranding(env, org) });
}

const classAllowed = `c.deleted_at IS NULL AND (c.owner_id=? OR EXISTS(SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=?) OR EXISTS(SELECT 1 FROM class_students s JOIN learners l ON l.id=s.learner_id WHERE s.class_id=c.id AND (l.user_id=? OR EXISTS(SELECT 1 FROM learner_parents p WHERE p.learner_id=l.id AND p.parent_id=?))))`;
const orgAllowed = `(EXISTS(SELECT 1 FROM organisation_members m WHERE m.organisation_id=o.id AND m.user_id=?) OR EXISTS(SELECT 1 FROM organisation_classes oc JOIN classes c ON c.id=oc.class_id WHERE oc.organisation_id=o.id AND ${classAllowed}))`;
export async function handleOrganisationBranding(
  request,
  env,
  user,
  { json, fail },
) {
  if (!hasAccountAccess(user))
    return fail('Please sign in.', 401, 'UNAUTHENTICATED');
  if (env.ORGANISATIONS_ENABLED !== 'true') return json({ branding: null });
  if (request.method !== 'GET') return fail('Use GET.', 405);
  const url = new URL(request.url),
    logo = url.pathname.match(
      /^\/api\/organisation-branding\/([a-f0-9-]{36})\/(logo|icon)$/,
    );
  if (url.pathname !== '/api/organisation-branding' && !logo)
    return fail('Not found.', 404);
  const classId = logo ? null : url.searchParams.get('classId'),
    org = logo?.[1] || url.searchParams.get('organisationId');
  if ((classId && !uuid.test(classId)) || (org && !uuid.test(org)))
    return fail('Not found.', 404);
  let records;
  if (classId) {
    records = await rows(
      env.DB.prepare(
        `SELECT ${fields} FROM classes c JOIN organisation_classes oc ON oc.class_id=c.id JOIN organisations o ON o.id=oc.organisation_id JOIN organisation_branding b ON b.organisation_id=o.id WHERE c.id=? AND b.enabled=1 AND ${classAllowed}`,
      ).bind(classId, user.id, user.id, user.id, user.id),
    );
  } else {
    records = await rows(
      env.DB.prepare(
        `SELECT ${fields} FROM organisations o JOIN organisation_branding b ON b.organisation_id=o.id WHERE b.enabled=1 AND ${orgAllowed}${org ? ' AND o.id=?' : ''} LIMIT 2`,
      ).bind(
        user.id,
        user.id,
        user.id,
        user.id,
        user.id,
        ...(org ? [org] : []),
      ),
    );
  }
  // Ambiguous multi-school home pages retain Ink Wire until a class is selected.
  const record = records.length === 1 ? records[0] : null;
  if (!logo) return json({ branding: record ? publicBrand(record) : null });
  const column = logo[2] === 'icon' ? 'icon' : 'logo';
  if (!record || !(column === 'icon' ? record.hasIcon : record.hasLogo))
    return fail('Logo not found.', 404);
  const asset = await env.DB.prepare(
    `SELECT ${column} AS image FROM organisation_branding WHERE organisation_id=? AND enabled=1`,
  )
    .bind(record.organisationId)
    .first();
  if (!asset?.image) return fail('Logo not found.', 404);
  return new Response(new Uint8Array(asset.image), {
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}
