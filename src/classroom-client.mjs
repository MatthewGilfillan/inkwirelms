import { timerLabel } from './classroom-model.mjs';
function toolVersion(tools, key) {
  const value = tools?.[key];
  if (value && (key === 'poll' || key === 'buzzer'))
    return JSON.stringify([value.id, value.open]);
  return JSON.stringify(value);
}
export class ClassroomClient {
  constructor(classId) {
    if (!/^[a-f0-9-]{36}$/.test(classId || ''))
      throw Error('Open Teacher tools from a class notebook.');
    this.path = '/api/classroom/classes/' + classId;
    this.userId = null;
    this.offset = 0;
    this.state = null;
  }
  async request(path = '', body) {
    const response = await fetch(this.path + path, {
      credentials: 'same-origin',
      cache: 'no-store',
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined
        ? {}
        : { body: JSON.stringify({ ...body, expectedUserId: this.userId }) }),
      signal: AbortSignal.timeout(30000),
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok)
      throw Object.assign(
        Error(value.message || 'Could not connect to the classroom.'),
        { status: response.status },
      );
    if (value.userId && this.userId && value.userId !== this.userId)
      throw Object.assign(
        Error('Your signed-in account changed. Reload this window.'),
        { status: 401 },
      );
    if (value.userId) this.userId = value.userId;
    if (value.serverNow) this.offset = value.serverNow - Date.now();
    return value;
  }
  async refresh() {
    const next = await this.request();
    if (this.state && next.revision < this.state.revision) {
      next.tools = this.state.tools;
      next.revision = this.state.revision;
    }
    this.state = next;
    return next;
  }
  time() {
    return timerLabel(this.state?.tools?.timer, Date.now() + this.offset);
  }
  async tool(body) {
    const original = toolVersion(this.state.tools, body.tool);
    for (let attempt = 0; ; attempt++) {
      try {
        const value = await this.request('/tools', {
          ...body,
          revision: this.state.revision,
        });
        if (value.revision >= this.state.revision)
          this.state = { ...this.state, ...value };
        return value;
      } catch (error) {
        if (error.status !== 409 || attempt >= 2) throw error;
        await this.refresh();
        if (toolVersion(this.state.tools, body.tool) !== original) throw error;
      }
    }
  }
}
export async function backgroundImage(
  file,
  { width = 1280, height = 720, max = 300000 } = {},
) {
  if (
    !file ||
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
    file.size > 12000000
  )
    throw Error('Choose a PNG, JPEG or WebP image under 12 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fffdf7';
    context.fillRect(0, 0, width, height);
    const scale = Math.min(width / bitmap.width, height / bitmap.height);
    context.drawImage(
      bitmap,
      (width - bitmap.width * scale) / 2,
      (height - bitmap.height * scale) / 2,
      bitmap.width * scale,
      bitmap.height * scale,
    );
    for (const quality of [0.88, 0.72, 0.55, 0.35]) {
      const value = canvas.toDataURL('image/jpeg', quality);
      if (value.length <= max) return value;
    }
    throw Error('Choose a simpler background image.');
  } finally {
    bitmap.close();
  }
}
export function downloadImage(data, name) {
  const link = document.createElement('a');
  link.href = data;
  link.download = name;
  link.click();
}
