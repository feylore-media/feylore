import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../app/auth-context";
import { useInstance } from "../app/instance-context";
import { api } from "./api";

/** Applies locale: authenticated user preference (or instance default if following), else installation default. */
export function InstanceLocaleSync() {
  const { user } = useAuth();
  const { defaultLocale } = useInstance();
  const { i18n } = useTranslation();

  useEffect(() => {
    if (!user) {
      void i18n.changeLanguage(defaultLocale);
      return;
    }

    let active = true;
    void api<{ data: { locale: string | null; effectiveLocale: string } }>(
      "/settings/language",
    )
      .then((res) => {
        if (active && res.data.effectiveLocale) {
          void i18n.changeLanguage(res.data.effectiveLocale);
        }
      })
      .catch(() => {
        if (active) {
          void i18n.changeLanguage(user.locale || defaultLocale);
        }
      });

    return () => {
      active = false;
    };
  }, [user, defaultLocale, i18n]);

  return null;
}
