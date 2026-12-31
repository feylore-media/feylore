import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import { Button } from "../../../components/primitives";

export function ComicFavoriteButton({
  comicId,
  canEdit,
}: {
  comicId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation("comics");
  const [favorite, setFavorite] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    void api<{ data: { favorite: boolean } }>(
      `/comics/${encodeURIComponent(comicId)}/favorite`,
    )
      .then((response) => setFavorite(response.data.favorite))
      .catch(() => setError(true));
  }, [comicId]);

  async function toggle() {
    const next = !favorite;
    setFavorite(next);
    setError(false);
    try {
      const response = await api<{ data: { favorite: boolean } }>(
        `/comics/${encodeURIComponent(comicId)}/favorite`,
        {
          method: "PUT",
          body: JSON.stringify({ favorite: next }),
        },
      );
      setFavorite(response.data.favorite);
    } catch {
      setFavorite(!next);
      setError(true);
    }
  }

  return (
    <>
      {canEdit ? (
        <Button
          variant={favorite ? "primary" : "subtle"}
          aria-pressed={favorite}
          onPress={() => void toggle()}
        >
          {t(favorite ? "removeComicFavorite" : "addComicFavorite")}
        </Button>
      ) : null}
      {error ? <p role="alert">{t("favoriteError")}</p> : null}
    </>
  );
}
