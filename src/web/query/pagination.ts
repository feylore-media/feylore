export interface CursorPage {
  page: { nextCursor?: string | null };
}

export function getNextPageCursor(response: CursorPage): string | undefined {
  return response.page.nextCursor ?? undefined;
}
