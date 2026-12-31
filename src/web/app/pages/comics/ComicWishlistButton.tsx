import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PERMISSIONS } from "@shared/permissions";
import type { PlannedItemPublic } from "@shared/video-domain";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import { ErrorState } from "../../../components/states";

export function ComicWishlistButton({ comicId }: { comicId: string }) {
  const { t } = useTranslation("comics");
  const canRead = usePermission(PERMISSIONS.COMICS_READ);
  const client = useQueryClient();
  const queryKey = ["account", "planned", "comic"];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      api<{ data: PlannedItemPublic[] }>("/planned?subjectType=comic", {
        signal,
      }),
    enabled: canRead,
  });
  const active =
    query.data?.data.some(
      (item) =>
        item.subjectId === comicId && item.intent === "acquisition_wishlist",
    ) ?? false;
  const mutation = useMutation({
    mutationFn: () =>
      active
        ? api(`/planned/comic/${comicId}?intent=acquisition_wishlist`, {
            method: "DELETE",
          })
        : api(`/planned/comic/${comicId}`, {
            method: "PUT",
            body: JSON.stringify({ intent: "acquisition_wishlist" }),
          }),
    onSuccess: () => void client.invalidateQueries({ queryKey }),
  });
  if (!canRead) return null;
  return (
    <>
      {query.isError || mutation.isError ? (
        <ErrorState message={t("wishlistError")} />
      ) : null}
      <Button
        variant={active ? "subtle" : "default"}
        isDisabled={mutation.isPending}
        onPress={() => mutation.mutate()}
      >
        {t(active ? "removeFromWishlist" : "addToWishlist")}
      </Button>
    </>
  );
}
