import { useTranslation } from "react-i18next";
import { ButtonLink } from "../primitives";
import styles from "./home.module.css";

export function HomeWelcome() {
  const { t } = useTranslation("home");

  return (
    <section className={styles.welcome}>
      <h1 className={styles.welcomeTitle}>{t("welcomeTitle")}</h1>
      <p className={styles.welcomeBody}>{t("welcomeBody")}</p>
      <div className={styles.welcomeActions}>
        <ButtonLink to="/books/import" variant="primary">
          {t("importBooks")}
        </ButtonLink>
        <ButtonLink to="/search">{t("browseSearch")}</ButtonLink>
      </div>
    </section>
  );
}
