import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Telegram Mini App initData validation, per
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 *
 * secret = HMAC-SHA256(key="WebAppData", msg=botToken)
 * data_check_string = "key=value" lines for every initData field except
 * "hash", sorted by key, joined with "\n"
 * expected = HMAC-SHA256(key=secret, msg=data_check_string) as hex
 *
 * Copied verbatim from Kalameh's server/src/auth.ts.
 */

export interface TelegramUser {
  id: number;
  firstName: string;
  username?: string | null;
  languageCode?: string;
}

export interface ValidatedInitData {
  user: TelegramUser;
  /** Present when the Mini App was opened from a group/supergroup. */
  chatInstance?: string;
  chatType?: string;
  authDate: number;
}

function hmacSha256Hex(key: string | Buffer, msg: string): string {
  return createHmac('sha256', key).update(msg, 'utf8').digest('hex');
}

/** Compute the expected hash for an initData string (without the hash field). */
export function computeInitDataHash(initData: string, botToken: string): string {
  const params = new URLSearchParams(initData);
  const pairs: Array<[string, string]> = [];
  for (const [key, value] of params.entries()) {
    if (key === 'hash') continue;
    pairs.push([key, value]);
  }
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheckString = pairs.map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken, 'utf8').digest();
  return hmacSha256Hex(secret, dataCheckString);
}

export function validateInitData(
  initData: string,
  botToken: string,
): ValidatedInitData | null {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const receivedHash = params.get('hash');
  if (!receivedHash) return null;
  const expected = computeInitDataHash(initData, botToken);
  const a = Buffer.from(receivedHash, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  const userRaw = params.get('user');
  if (!userRaw) return null;
  let userJson: Record<string, unknown>;
  try {
    userJson = JSON.parse(userRaw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof userJson.id !== 'number') return null;

  const authDate = Number(params.get('auth_date') ?? 0);
  // initData older than 24h is stale — reject it (Telegram recommends this).
  if (!authDate || Date.now() / 1000 - authDate > 86_400) return null;

  return {
    user: {
      id: userJson.id,
      firstName: typeof userJson.first_name === 'string' ? userJson.first_name : '',
      username: typeof userJson.username === 'string' ? userJson.username : null,
      languageCode:
        typeof userJson.language_code === 'string' ? userJson.language_code : undefined,
    },
    chatInstance: params.get('chat_instance') ?? undefined,
    chatType: params.get('chat_type') ?? undefined,
    authDate,
  };
}
