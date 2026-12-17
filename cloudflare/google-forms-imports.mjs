import { convertGoogleForm } from '../dist/google-forms-model.mjs';

const ttl = 10 * 60 * 1000,
  scope = 'https://www.googleapis.com/auth/forms.body.readonly';
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
const json = (value, status = 200) => Response.json(value, { status, headers });
const fail = (message, status = 400) => json({ message }, status);
const hash = async (value) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
    ),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
const token = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
const teacher = (user) =>
  user?.emailVerified && user.requestedRole === 'teacher';

export async function purgeGoogleFormsImports(env) {
  await env.DB.prepare('DELETE FROM google_forms_imports WHERE expires_at <= ?')
    .bind(Date.now())
    .run();
}

// The browser may have no Ink Wire cookie. Its one-use ticket can only complete
// the exact form read requested in the app. Reading the result requires the
// initiating teacher's signed-in session. It cannot publish or change a quiz.
export async function handleGoogleFormsImports(
  request,
  env,
  user,
  { readJSON, fetcher = fetch } = {},
) {
  const path = new URL(request.url).pathname,
    now = Date.now();
  if (request.method === 'GET') {
    if (!teacher(user))
      return fail('Sign in as the teacher who started this import.', 403);
    const id = path.match(
      /^\/api\/google-forms-imports\/([a-f0-9-]{36})$/,
    )?.[1];
    if (!id) return fail('Import not found.', 404);
    const row = await env.DB.prepare(
      'SELECT phase FROM google_forms_imports WHERE id=? AND user_id=? AND expires_at>?',
    )
      .bind(id, user.id, now)
      .first();
    return row
      ? json({ phase: row.phase })
      : fail('This import expired or was closed. Connect Google again.', 410);
  }
  if (request.method !== 'POST') return fail('Method not allowed.', 405);
  if (request.headers.get('Origin') !== env.APP_ORIGIN)
    return fail('Invalid origin.', 403);
  let body;
  try {
    body = await readJSON(request, 16384);
  } catch {
    return fail('Invalid import request.');
  }
  const action = path.split('/').at(-1);
  if (['start', 'consume', 'cancel'].includes(action)) {
    if (!teacher(user)) return fail('Teacher access required.', 403);
    if (action === 'start') {
      if (!env.GOOGLE_DRIVE_CLIENT_ID)
        return fail('Google Forms is not connected to Ink Wire yet.', 503);
      if (!/^[a-zA-Z0-9_-]{1,200}$/.test(body.formId || ''))
        return fail('Copy the Google Form editor link and try again.');
      await purgeGoogleFormsImports(env);
      const count = await env.DB.prepare(
        'SELECT count(*) AS n FROM google_forms_imports WHERE user_id=?',
      )
        .bind(user.id)
        .first();
      if (count.n >= 5)
        return fail(
          'Close an earlier Google import or wait a few minutes before starting another.',
          429,
        );
      const id = crypto.randomUUID(),
        ticket = token(),
        expiresAt = now + ttl;
      await env.DB.prepare(
        "INSERT INTO google_forms_imports(id,user_id,ticket_hash,form_id,phase,created_at,expires_at) VALUES(?,?,?,?,'pending',?,?)",
      )
        .bind(id, user.id, await hash(ticket), body.formId, now, expiresAt)
        .run();
      return json({
        id,
        url: env.APP_ORIGIN + '/google-forms-connect#ticket=' + ticket,
        expiresAt,
      });
    }
    if (!/^[a-f0-9-]{36}$/.test(body.id || ''))
      return fail('Import not found.', 404);
    if (action === 'cancel') {
      await env.DB.prepare(
        'DELETE FROM google_forms_imports WHERE id=? AND user_id=?',
      )
        .bind(body.id, user.id)
        .run();
      return json({ cancelled: true });
    }
    const row = await env.DB.prepare(
      "DELETE FROM google_forms_imports WHERE id=? AND user_id=? AND phase='ready' AND expires_at>? RETURNING result_json",
    )
      .bind(body.id, user.id, now)
      .first();
    return row
      ? json({ converted: JSON.parse(row.result_json) })
      : fail(
          'The import is not ready or has already been received. Connect again.',
          409,
        );
  }
  if (!['describe', 'complete'].includes(action))
    return fail('Import not found.', 404);
  if (!/^[a-f0-9]{64}$/.test(body.ticket || ''))
    return fail(
      'This connection link is invalid. Start again in Ink Wire.',
      410,
    );
  const ticketHash = await hash(body.ticket);
  const row = await env.DB.prepare(
    'SELECT id,form_id,phase FROM google_forms_imports WHERE ticket_hash=? AND expires_at>?',
  )
    .bind(ticketHash, now)
    .first();
  if (!row || row.phase !== 'pending')
    return fail(
      'This connection link expired or has already been used. Return to Ink Wire.',
      410,
    );
  if (action === 'describe')
    return json({
      clientId: env.GOOGLE_DRIVE_CLIENT_ID || '',
      formId: row.form_id,
      scope,
    });
  if (
    typeof body.accessToken !== 'string' ||
    body.accessToken.length < 10 ||
    body.accessToken.length > 8192 ||
    /[\r\n]/.test(body.accessToken)
  )
    return fail('Google did not provide access. Try again.');
  const claimed = await env.DB.prepare(
    "UPDATE google_forms_imports SET phase='reading' WHERE id=? AND phase='pending' AND expires_at>? RETURNING id",
  )
    .bind(row.id, now)
    .first();
  if (!claimed) return fail('This connection link has already been used.', 409);
  try {
    const response = await fetcher(
      'https://forms.googleapis.com/v1/forms/' +
        encodeURIComponent(row.form_id),
      {
        headers: { Authorization: 'Bearer ' + body.accessToken },
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw Error(
        response.status === 401
          ? 'Google access expired. Connect again.'
          : response.status === 403
            ? 'Google could not read this form. Use an account with editor access and check that Google Forms API is enabled.'
            : 'Form not found. Check its editor link in Ink Wire.',
      );
    }
    const reader = response.body.getReader(),
      parts = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 2 * 1024 * 1024) {
          await reader.cancel();
          throw Error('This form is too large. Import a smaller copy.');
        }
        parts.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const converted = convertGoogleForm(
      JSON.parse(await new Blob(parts).text()),
    );
    const saved = await env.DB.prepare(
      "UPDATE google_forms_imports SET phase='ready',result_json=? WHERE id=? AND phase='reading' AND expires_at>? RETURNING id",
    )
      .bind(JSON.stringify(converted), row.id, Date.now())
      .first();
    return saved
      ? json({ ready: true })
      : fail('The import was closed in Ink Wire. Start a new connection.', 410);
  } catch (error) {
    await env.DB.prepare(
      "UPDATE google_forms_imports SET phase='pending' WHERE id=? AND phase='reading'",
    )
      .bind(row.id)
      .run();
    const message =
      error.name === 'TimeoutError'
        ? 'Google took too long. Try again.'
        : error.message?.startsWith('Google ') ||
            error.message?.startsWith('Form not found') ||
            error.message?.startsWith('This form is too large')
          ? error.message
          : 'Could not read the Google Form. Try again.';
    return fail(message, 502);
  }
}
