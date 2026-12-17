import { betterAuth } from 'better-auth';
import { username } from 'better-auth/plugins';
import {
  normalizeUsername,
  validUsername,
  internalStudentEmail,
} from './account-access.mjs';
import { renderAccountEmail } from './account-emails.mjs';
import { deliverEmail } from './email-delivery.mjs';

export const normalizeEmail = (value) =>
  typeof value === 'string' ? value.trim().toLowerCase() : '';
export async function digest(value) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

// The caller supplies a delivery function; tests use an in-memory mailbox.
export function authOptions(env, deliver, context = {}) {
  const accountLink = (mode, token) =>
    `${env.APP_ORIGIN}/account.html#${mode}=${encodeURIComponent(token)}${context.join ? '&join=' + encodeURIComponent(context.join) : ''}`;
  return {
    appName: 'Ink Wire LMS',
    baseURL: env.APP_ORIGIN,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    database: env.AUTH_DB || env.DB,
    trustedOrigins: [env.APP_ORIGIN],
    logger: { disabled: true },
    // Account type selects a workspace. Class membership is checked separately.
    user: {
      additionalFields: {
        requestedRole: {
          type: ['parent', 'student', 'teacher', 'pending'],
          required: true,
          defaultValue: 'pending',
          input: true,
        },
        managedStudent: {
          type: 'boolean',
          required: false,
          defaultValue: false,
          input: false,
        },
      },
    },
    plugins: [
      username({
        minUsernameLength: 4,
        maxUsernameLength: 30,
        immutableUsername: true,
        usernameNormalization: normalizeUsername,
        usernameValidator: validUsername,
      }),
    ],
    // The only exposed username endpoint is our managed-student wrapper.
    disabledPaths: ['/is-username-available', '/update-user', '/delete-user'],
    socialProviders:
      env.GOOGLE_SIGNIN_CLIENT_ID && env.GOOGLE_SIGNIN_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_SIGNIN_CLIENT_ID,
              clientSecret: env.GOOGLE_SIGNIN_CLIENT_SECRET,
              accessType: 'online',
              prompt: 'select_account',
              includeGrantedScopes: false,
            },
          }
        : {},
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
        allowDifferentEmails: false,
        allowUnlinkingAll: false,
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: context.managedStudentSignIn !== true,
      autoSignIn: false,
      minPasswordLength: 15,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 1800,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        if (internalStudentEmail(user.email)) return;
        await deliver(user.email, 'reset', accountLink('reset', token));
      },
    },
    emailVerification: {
      expiresIn: 3600,
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, token }) => {
        if (internalStudentEmail(user.email)) return;
        await env.DB.prepare(
          'DELETE FROM activation_links WHERE expires_at < ?',
        )
          .bind(Date.now())
          .run();
        await env.DB.prepare(
          'INSERT OR IGNORE INTO activation_links (token_hash, email, expires_at) VALUES (?, ?, ?)',
        )
          .bind(
            await digest(token),
            normalizeEmail(user.email),
            Date.now() + 3600000,
          )
          .run();
        await deliver(user.email, 'activate', accountLink('activate', token));
      },
    },
    verification: { storeIdentifier: 'hashed' },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 30,
      customRules: {
        '/sign-up/email': { window: 60, max: 3 },
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-in/username': { window: 60, max: 5 },
        '/sign-in/social': { window: 60, max: 10 },
        '/request-password-reset': { window: 60, max: 3 },
        '/send-verification-email': { window: 60, max: 3 },
        '/reset-password': { window: 60, max: 5 },
        '/verify-email': { window: 60, max: 5 },
      },
    },
    advanced: {
      useSecureCookies: true,
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
      defaultCookieAttributes: {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({
            data: { ...user, email: normalizeEmail(user.email) },
          }),
        },
      },
      // Sign-in needs the provider ID, not long-lived access to Google data.
      account: {
        create: {
          before: async (account) => ({
            data:
              account.providerId === 'google'
                ? {
                    ...account,
                    accessToken: null,
                    refreshToken: null,
                    idToken: null,
                  }
                : account,
          }),
        },
        update: {
          before: async (account) => ({
            data: {
              ...account,
              accessToken: null,
              refreshToken: null,
              idToken: null,
            },
          }),
        },
      },
    },
  };
}

export function createAuth(env, delivery = {}) {
  const options = authOptions(
    env,
    async (to, kind, url) => {
      await deliverEmail(
        env,
        to,
        renderAccountEmail({ origin: env.APP_ORIGIN, kind, url }),
      );
    },
    delivery,
  );
  // Better Auth deliberately catches notification failures. Surface a safe failure
  // to our form instead of telling the visitor to expect mail that was not accepted.
  for (const [config, key] of [
    [options.emailVerification, 'sendVerificationEmail'],
    [options.emailAndPassword, 'sendResetPassword'],
  ]) {
    const send = config[key];
    config[key] = async (...args) => {
      try {
        await send(...args);
      } catch {
        delivery.failed = true;
      }
    };
  }
  return betterAuth(options);
}
