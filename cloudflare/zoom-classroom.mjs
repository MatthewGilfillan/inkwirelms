export function classroomPilot(env) {
  return Boolean(
    env.ZOOM_MEETING_SDK_CLIENT_ID &&
    env.ZOOM_MEETING_SDK_CLIENT_SECRET &&
    env.ZOOM_MEETING_SDK_ACCOUNT_ID,
  );
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export async function meetingSignature(env, meetingNumber, role) {
  const encode = (value) =>
    base64url(new TextEncoder().encode(JSON.stringify(value)));
  const iat = Math.floor(Date.now() / 1000) - 30;
  const exp = iat + 35 * 60;
  const payload = {
    appKey: env.ZOOM_MEETING_SDK_CLIENT_ID,
    mn: meetingNumber,
    role,
    iat,
    exp,
    tokenExp: exp,
  };
  const data = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode(payload);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.ZOOM_MEETING_SDK_CLIENT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return (
    data +
    '.' +
    base64url(
      new Uint8Array(
        await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)),
      ),
    )
  );
}
