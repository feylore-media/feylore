import { fetchMe } from "./api";

/** Header the server compares to the cookie session without selecting by it. */
export const EXPECTED_USER_ID_HEADER = "X-Feylore-Expected-User-Id";

/**
 * True when the browser cookie session's authenticated user matches the
 * tab's expected account. Never uses the expected id to choose a DB row.
 */
export async function sessionMatchesExpectedAccount(
  expectedUserId: string,
): Promise<boolean> {
  if (!expectedUserId) return false;
  try {
    const me = await fetchMe();
    return me.data.user?.id === expectedUserId;
  } catch {
    return false;
  }
}

/** Request headers that bind a client expected account to the session check. */
export function expectedAccountHeaders(
  expectedUserId: string,
): Record<string, string> {
  return { [EXPECTED_USER_ID_HEADER]: expectedUserId };
}
