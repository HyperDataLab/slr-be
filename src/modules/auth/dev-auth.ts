import { env } from '../../config/env.js';

export interface DevAuthAccount {
  uid: string;
  email: string;
  displayName: string;
  globalRole: 'ADMIN' | 'USER';
  password?: string;
  aliases: string[];
}

const normalize = (value: unknown) => String(value || '').trim().toLowerCase();

const getExtraDevAuthAccounts = (): DevAuthAccount[] => {
  if (!env.DEV_AUTH_EXTRA_USERS_JSON?.trim()) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(env.DEV_AUTH_EXTRA_USERS_JSON);
  } catch {
    throw new Error('DEV_AUTH_EXTRA_USERS_JSON must contain a valid JSON array');
  }

  if (!Array.isArray(parsed)) {
    throw new Error('DEV_AUTH_EXTRA_USERS_JSON must contain a JSON array');
  }

  return parsed.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];

    const value = item as Record<string, unknown>;
    const uid = String(value.uid || '').trim();
    const email = String(value.email || '').trim();
    if (!uid || !email) return [];

    const aliases = Array.isArray(value.aliases)
      ? value.aliases.map(String).filter(Boolean)
      : [email.split('@')[0]];

    return [{
      uid,
      email,
      displayName: String(value.displayName || email.split('@')[0]),
      globalRole: value.globalRole === 'ADMIN' ? 'ADMIN' : 'USER',
      password: String(value.password || env.SEED_REVIEWER_PASSWORD || ''),
      aliases,
    }];
  });
};

export const getDevAuthAccounts = (): DevAuthAccount[] => [
  {
    uid: env.DEV_AUTH_UID?.trim() || 'admin_user',
    email: env.DEV_AUTH_EMAIL?.trim() || 'admin@slr.local',
    displayName: env.DEV_AUTH_DISPLAY_NAME?.trim() || 'Admin User',
    globalRole: env.DEV_AUTH_ROLE,
    password: env.SEED_ADMIN_PASSWORD,
    aliases: ['admin'],
  },
  {
    uid: env.DEV_AUTH_REVIEWER_UID,
    email: env.DEV_AUTH_REVIEWER_EMAIL,
    displayName: env.DEV_AUTH_REVIEWER_DISPLAY_NAME,
    globalRole: 'USER',
    password: env.SEED_REVIEWER_PASSWORD,
    aliases: ['reviewer', 'janedoe'],
  },
  {
    uid: 'leader_user',
    email: 'leader@slr.local',
    displayName: 'Project Leader',
    globalRole: 'USER',
    password: env.SEED_REVIEWER_PASSWORD,
    aliases: ['leader'],
  },
  ...getExtraDevAuthAccounts(),
];

export const findDevAuthAccountByLogin = (login: string) => {
  const normalizedLogin = normalize(login);
  return getDevAuthAccounts().find((account) =>
    [account.email, ...account.aliases].some((value) => normalize(value) === normalizedLogin),
  );
};

export const findDevAuthAccountByUid = (uid: string) =>
  getDevAuthAccounts().find((account) => account.uid === uid);
