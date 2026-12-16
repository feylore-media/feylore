import { clearCachedFontDescriptor } from "./fontCache";

export const APPLICATION_FONT_CHANGE_EVENT = "feylore:application-font-changed";

/** Notify FontSync that the user updated their application font preference. */
export function notifyApplicationFontChanged(): void {
  clearCachedFontDescriptor();
  window.dispatchEvent(new CustomEvent(APPLICATION_FONT_CHANGE_EVENT));
}
