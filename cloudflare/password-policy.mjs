// Apply only when setting a password. Existing passwords continue to sign in.
// Spaces, paste and password managers are supported; no composition rules.
const common = new Set([
  'passwordpassword',
  'password123456789',
  '123456789012345',
  '1234567890123456',
  'qwertyuiopasdfgh',
  'qwertyuiopasdfghjkl',
  'letmeinletmeinletmein',
  'iloveyouiloveyou',
  'inkwireeducation',
  'inkwirelms123456',
]);
export function passwordProblem(value) {
  if (
    typeof value !== 'string' ||
    Array.from(value).length < 15 ||
    value.length > 128
  )
    return 'Use 15–128 characters. A few unrelated words make a memorable password.';
  const folded = value.normalize('NFKC').toLowerCase().replace(/\s/g, '');
  if (
    common.has(folded) ||
    /^(.)\1+$/.test(folded) ||
    /^(..|...|....)\1{3,}$/.test(folded)
  )
    return 'Choose a less predictable password. Try a few unrelated words.';
  return '';
}
