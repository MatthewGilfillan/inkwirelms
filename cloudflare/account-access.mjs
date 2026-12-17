// A managed learner is authorized by a verified adult, not by a fictional email
// verification. Only server-side provisioning can set managedStudent.
export const isManagedStudent = (user) =>
  user?.managedStudent === true && user.requestedRole === 'student';
export const hasAccountAccess = (user) =>
  Boolean(user && (user.emailVerified === true || isManagedStudent(user)));
export const normalizeUsername = (value) =>
  typeof value === 'string' ? value.trim().toLowerCase() : '';
export const validUsername = (value) => /^[a-z][a-z0-9_-]{3,29}$/.test(value);
export const internalStudentEmail = (value) =>
  typeof value === 'string' &&
  value.toLowerCase().endsWith('@students.inkwire.invalid');
export const recentAccountSession = (session) => {
  const created = new Date(session?.session?.createdAt).getTime();
  return (
    Number.isFinite(created) &&
    Date.now() - created >= 0 &&
    Date.now() - created < 20 * 60 * 1000
  );
};
