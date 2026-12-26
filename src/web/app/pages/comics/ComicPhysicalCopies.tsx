import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { PhysicalCopyPublic } from "@shared/books";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import { Button, Input } from "../../../components/primitives";
import { ErrorState } from "../../../components/states";
import styles from "./comics.module.css";

export function ComicPhysicalCopies({ comicRef }: { comicRef: string }) {
  const { t } = useTranslation("comics");
  const canManage = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const client = useQueryClient();
  const [format, setFormat] = useState("");
  const [borrowerName, setBorrowerName] = useState("");
  const queryKey = ["account", "comics", "physical-copies", comicRef];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api<{ data: PhysicalCopyPublic[] }>(`/comics/${encodeURIComponent(comicRef)}/physical-copies`, { signal }),
  });
  const add = useMutation({
    mutationFn: () => api(`/comics/${encodeURIComponent(comicRef)}/physical-copies`, { method: "POST", body: JSON.stringify({ format: format.trim() || undefined }) }),
    onSuccess: () => { setFormat(""); void client.invalidateQueries({ queryKey }); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/comics/${encodeURIComponent(comicRef)}/physical-copies/${id}`, { method: "DELETE" }),
    onSuccess: () => void client.invalidateQueries({ queryKey }),
  });
  const lend = useMutation({
    mutationFn: (id: string) => api(`/comics/${encodeURIComponent(comicRef)}/physical-copies/${id}/lend`, { method: "POST", body: JSON.stringify({ borrowerName: borrowerName.trim() }) }),
    onSuccess: () => void client.invalidateQueries({ queryKey }),
  });
  const returnCopy = useMutation({
    mutationFn: (id: string) => api(`/comics/${encodeURIComponent(comicRef)}/physical-copies/${id}/return`, { method: "POST" }),
    onSuccess: () => void client.invalidateQueries({ queryKey }),
  });
  return (
    <section className={styles.physicalSection} aria-labelledby="comic-physical-heading">
      <h2 id="comic-physical-heading">{t("physicalCopies")}</h2>
      {query.isError || add.isError || remove.isError || lend.isError || returnCopy.isError ? <ErrorState message={t("physicalCopiesError")} /> : null}
      {canManage ? <form className={styles.gapForm} onSubmit={(event) => { event.preventDefault(); add.mutate(); }}>
        <label htmlFor="comic-copy-format">{t("physicalFormat")}</label>
        <Input id="comic-copy-format" value={format} onChange={(event) => setFormat(event.currentTarget.value)} maxLength={80} />
        <Button type="submit" isDisabled={add.isPending}>{t("addPhysicalCopy")}</Button>
      </form> : null}
      {canManage && query.data?.data.some((copy) => !copy.activeLoan) ? <div className={styles.borrowerField}>
        <label htmlFor="comic-copy-borrower">{t("borrowerName")}</label>
        <Input id="comic-copy-borrower" value={borrowerName} onChange={(event) => setBorrowerName(event.currentTarget.value)} maxLength={200} />
      </div> : null}
      {query.data?.data.map((copy) => <div className={styles.gapRow} key={copy.id}>
        <span>{copy.format || t("unspecifiedFormat")}{copy.location ? ` · ${copy.location}` : ""}{copy.activeLoan ? ` — ${t("loanedTo", { name: copy.activeLoan.borrowerName })}` : ""}</span>
        {canManage ? <div className={styles.copyActions}>
          <Button variant="subtle" isDisabled={lend.isPending || returnCopy.isPending || (!copy.activeLoan && !borrowerName.trim())} onPress={() => copy.activeLoan ? returnCopy.mutate(copy.id) : lend.mutate(copy.id)}>{t(copy.activeLoan ? "returnCopy" : "lendCopy")}</Button>
          <Button variant="subtle" isDisabled={remove.isPending || !!copy.activeLoan} onPress={() => remove.mutate(copy.id)}>{t("remove")}</Button>
        </div> : null}
      </div>)}
      {query.data?.data.length === 0 ? <p>{t("noPhysicalCopies")}</p> : null}
    </section>
  );
}
