import { useEffect } from "react";
import { useTranslation } from "react-i18next";
const handledNavigation = new WeakSet<Event>();
/** Native navigation remains authoritative; only dirty forms intercept leaving. */
export function useAdminDraftGuard(dirty: boolean) {
  const { t } = useTranslation("admin");
  useEffect(() => {
    if (!dirty) return;
    const warning = () => t("waveA.unsaved");
    const unload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const click = (e: MouseEvent) => {
      const anchor = (e.target as Element)?.closest?.("a[href]");
      if (
        anchor &&
        !(anchor as HTMLAnchorElement).download &&
        !e.defaultPrevented &&
        !window.confirm(warning())
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const navigation = (window as Window & { navigation?: EventTarget })
      .navigation;
    const navigate = (e: Event) => {
      if (handledNavigation.has(e) || e.defaultPrevented) return;
      handledNavigation.add(e);
      if (e.cancelable && !window.confirm(warning())) e.preventDefault();
    };
    window.addEventListener("beforeunload", unload);
    if (navigation) navigation.addEventListener("navigate", navigate);
    else document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      if (navigation) navigation.removeEventListener("navigate", navigate);
      else document.removeEventListener("click", click, true);
    };
  }, [dirty, t]);
}
