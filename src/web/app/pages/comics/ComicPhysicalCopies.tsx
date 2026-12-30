import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  PhysicalCopyPublic,
  BookManifestationDetail,
} from "@shared/books";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import {
  Button,
  Checkbox,
  Input,
  Select,
} from "../../../components/primitives";
import { ErrorState } from "../../../components/states";
import styles from "./comics.module.css";

function toLocalDateTimeInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

export function ComicPhysicalCopies({ comicRef }: { comicRef: string }) {
  const { t } = useTranslation("comics");
  const canManage = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const client = useQueryClient();
  const [format, setFormat] = useState("");
  const [manifestationId, setManifestationId] = useState("");
  const editions = useQuery({
    queryKey: ["account", "comics", "editions", comicRef],
    queryFn: ({ signal }) =>
      api<{ data: { editions: BookManifestationDetail[] } }>(
        `/comics/${comicRef}/editions`,
        { signal },
      ),
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [location, setLocation] = useState("");
  const [condition, setCondition] = useState("");
  const [signed, setSigned] = useState(false);
  const [signer, setSigner] = useState("");
  const [copyNumber, setCopyNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [printing, setPrinting] = useState("");
  const [variantDescription, setVariantDescription] = useState("");
  const [gradingAuthority, setGradingAuthority] = useState("");
  const [grade, setGrade] = useState("");
  const [slabCertNumber, setSlabCertNumber] = useState("");
  const [acquiredFrom, setAcquiredFrom] = useState("");
  const [acquiredAt, setAcquiredAt] = useState("");
  const [purchasePrice, setPurchasePrice] = useState("");
  const [borrowerName, setBorrowerName] = useState("");
  const queryKey = ["account", "comics", "physical-copies", comicRef];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      api<{ data: PhysicalCopyPublic[] }>(
        `/comics/${encodeURIComponent(comicRef)}/physical-copies`,
        { signal },
      ),
  });
  const reset = () => {
    setEditingId(null);
    setShowForm(false);
    setManifestationId("");
    setLocation("");
    setCondition("");
    setSigned(false);
    setSigner("");
    setCopyNumber("");
    setNotes("");
    setFormat("");
    setPrinting("");
    setVariantDescription("");
    setGradingAuthority("");
    setGrade("");
    setSlabCertNumber("");
    setAcquiredFrom("");
    setAcquiredAt("");
    setPurchasePrice("");
  };
  const save = useMutation({
    mutationFn: () =>
      api(
        editingId
          ? `/comics/${encodeURIComponent(comicRef)}/physical-copies/${editingId}`
          : `/comics/${encodeURIComponent(comicRef)}/physical-copies`,
        {
          method: editingId ? "PATCH" : "POST",
          body: JSON.stringify({
            format: format.trim() || (editingId ? null : undefined),
            manifestationId: manifestationId || null,
            location: location.trim() || (editingId ? null : undefined),
            condition: condition.trim() || (editingId ? null : undefined),
            isSigned: signed,
            signer: signer.trim() || (editingId ? null : undefined),
            copyNumber: copyNumber
              ? Number(copyNumber)
              : editingId
                ? null
                : undefined,
            notes: notes.trim() || (editingId ? null : undefined),
            printing: printing.trim() || (editingId ? null : undefined),
            variantDescription:
              variantDescription.trim() || (editingId ? null : undefined),
            gradingAuthority:
              gradingAuthority.trim() || (editingId ? null : undefined),
            grade: grade.trim() || (editingId ? null : undefined),
            slabCertNumber:
              slabCertNumber.trim() || (editingId ? null : undefined),
            acquiredFrom: acquiredFrom.trim() || (editingId ? null : undefined),
            acquiredAt: acquiredAt
              ? new Date(acquiredAt).toISOString()
              : editingId
                ? null
                : undefined,
            purchasePriceCents: purchasePrice
              ? Math.round(Number(purchasePrice) * 100)
              : editingId
                ? null
                : undefined,
          }),
        },
      ),
    onSuccess: () => {
      reset();
      void client.invalidateQueries({ queryKey });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api(`/comics/${encodeURIComponent(comicRef)}/physical-copies/${id}`, {
        method: "DELETE",
      }),
    onSuccess: () => void client.invalidateQueries({ queryKey }),
  });
  const lend = useMutation({
    mutationFn: (id: string) =>
      api(
        `/comics/${encodeURIComponent(comicRef)}/physical-copies/${id}/lend`,
        {
          method: "POST",
          body: JSON.stringify({ borrowerName: borrowerName.trim() }),
        },
      ),
    onSuccess: () => void client.invalidateQueries({ queryKey }),
  });
  const returnCopy = useMutation({
    mutationFn: (id: string) =>
      api(
        `/comics/${encodeURIComponent(comicRef)}/physical-copies/${id}/return`,
        { method: "POST" },
      ),
    onSuccess: () => void client.invalidateQueries({ queryKey }),
  });
  return (
    <section
      className={styles.physicalSection}
      aria-labelledby="comic-physical-heading"
    >
      <h2 id="comic-physical-heading">{t("physicalCopies")}</h2>
      {query.isError ||
      save.isError ||
      remove.isError ||
      lend.isError ||
      returnCopy.isError ? (
        <ErrorState message={t("physicalCopiesError")} />
      ) : null}
      {canManage && !showForm ? (
        <div>
          <Button
            type="button"
            variant="subtle"
            onPress={() => {
              reset();
              setShowForm(true);
            }}
          >
            {t("addPhysicalCopy")}
          </Button>
        </div>
      ) : null}
      {canManage && showForm ? (
        <form
          className={styles.copyForm}
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <label htmlFor="comic-copy-edition">{t("copyEdition")}</label>
          <Select
            id="comic-copy-edition"
            value={manifestationId}
            onChange={(event) => setManifestationId(event.target.value)}
          >
            <option value="">{t("unknownEdition")}</option>
            {editions.data?.data.editions.map((edition) => (
              <option key={edition.id} value={edition.id}>
                {edition.label}
              </option>
            ))}
          </Select>
          <label htmlFor="comic-copy-format">{t("physicalFormat")}</label>
          <Input
            id="comic-copy-format"
            value={format}
            onChange={(event) => setFormat(event.currentTarget.value)}
            maxLength={80}
          />
          <details className={styles.copyDetails}>
            <summary>{t("comicCopyCollectorDetails")}</summary>
            <div className={styles.copyFields}>
              <label>
                {t("storageLocation")}
                <Input
                  value={location}
                  onChange={(event) => setLocation(event.currentTarget.value)}
                  maxLength={500}
                />
              </label>
              <label>
                {t("copyCondition")}
                <Input
                  value={condition}
                  onChange={(event) => setCondition(event.currentTarget.value)}
                  maxLength={200}
                />
              </label>
              <label>
                {t("copyNumber")}
                <Input
                  type="number"
                  min="1"
                  step="1"
                  value={copyNumber}
                  onChange={(event) => setCopyNumber(event.currentTarget.value)}
                />
              </label>
              <label>
                {t("signer")}
                <Input
                  value={signer}
                  onChange={(event) => setSigner(event.currentTarget.value)}
                  maxLength={300}
                />
              </label>
              <label>
                {t("copyNotes")}
                <Input
                  value={notes}
                  onChange={(event) => setNotes(event.currentTarget.value)}
                  maxLength={10_000}
                />
              </label>
              <Checkbox isSelected={signed} onChange={setSigned}>
                {t("signedCopy")}
              </Checkbox>
              <label>
                {t("printing")}
                <Input
                  value={printing}
                  onChange={(event) => setPrinting(event.currentTarget.value)}
                  maxLength={200}
                />
              </label>
              <label>
                {t("variantDescription")}
                <Input
                  value={variantDescription}
                  onChange={(event) =>
                    setVariantDescription(event.currentTarget.value)
                  }
                  maxLength={500}
                />
              </label>
              <label>
                {t("gradingAuthority")}
                <Input
                  value={gradingAuthority}
                  onChange={(event) =>
                    setGradingAuthority(event.currentTarget.value)
                  }
                  maxLength={120}
                />
              </label>
              <label>
                {t("grade")}
                <Input
                  value={grade}
                  onChange={(event) => setGrade(event.currentTarget.value)}
                  maxLength={80}
                />
              </label>
              <label>
                {t("slabCertNumber")}
                <Input
                  value={slabCertNumber}
                  onChange={(event) =>
                    setSlabCertNumber(event.currentTarget.value)
                  }
                  maxLength={200}
                />
              </label>
              <label>
                {t("acquiredFrom")}
                <Input
                  value={acquiredFrom}
                  onChange={(event) =>
                    setAcquiredFrom(event.currentTarget.value)
                  }
                  maxLength={500}
                />
              </label>
              <label>
                {t("acquiredAt")}
                <Input
                  type="datetime-local"
                  value={acquiredAt}
                  onChange={(event) => setAcquiredAt(event.currentTarget.value)}
                />
              </label>
              <label>
                {t("purchasePrice")}
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={purchasePrice}
                  onChange={(event) =>
                    setPurchasePrice(event.currentTarget.value)
                  }
                />
              </label>
            </div>
          </details>
          <div className={styles.copyActions}>
            <Button type="submit" isDisabled={save.isPending}>
              {t(editingId ? "savePhysicalCopy" : "addPhysicalCopy")}
            </Button>
            <Button type="button" variant="subtle" onPress={reset}>
              {t("cancel")}
            </Button>
            {editingId ? (
              <Button type="button" variant="subtle" onPress={reset}>
                {t("cancel")}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
      {canManage && query.data?.data.some((copy) => !copy.activeLoan) ? (
        <div className={styles.borrowerField}>
          <label htmlFor="comic-copy-borrower">{t("borrowerName")}</label>
          <Input
            id="comic-copy-borrower"
            value={borrowerName}
            onChange={(event) => setBorrowerName(event.currentTarget.value)}
            maxLength={200}
          />
        </div>
      ) : null}
      {query.data?.data.map((copy) => (
        <div className={styles.gapRow} key={copy.id}>
          {copy.manifestationId ? (
            <a href={`#edition-${copy.manifestationId}`}>
              {editions.data?.data.editions.find(
                (edition) => edition.id === copy.manifestationId,
              )?.label || t("copyEdition")}
            </a>
          ) : (
            <span>{t("unknownEdition")}</span>
          )}
          <span>
            {copy.format || t("unspecifiedFormat")}
            {copy.printing ? ` · ${copy.printing}` : ""}
            {copy.variantDescription ? ` · ${copy.variantDescription}` : ""}
            {copy.gradingAuthority && copy.grade
              ? ` · ${copy.gradingAuthority} ${copy.grade}`
              : ""}
            {copy.location ? ` · ${copy.location}` : ""}
            {copy.activeLoan
              ? ` — ${t("loanedTo", { name: copy.activeLoan.borrowerName })}`
              : ""}
          </span>
          {canManage ? (
            <div className={styles.copyActions}>
              <Button
                variant="subtle"
                onPress={() => {
                  setEditingId(copy.id);
                  setShowForm(true);
                  setFormat(copy.format ?? "");
                  setLocation(copy.location ?? "");
                  setManifestationId(copy.manifestationId ?? "");
                  setCondition(copy.condition ?? "");
                  setSigned(copy.isSigned);
                  setSigner(copy.signer ?? "");
                  setCopyNumber(
                    copy.copyNumber == null ? "" : String(copy.copyNumber),
                  );
                  setNotes(copy.notes ?? "");
                  setPrinting(copy.printing ?? "");
                  setVariantDescription(copy.variantDescription ?? "");
                  setGradingAuthority(copy.gradingAuthority ?? "");
                  setGrade(copy.grade ?? "");
                  setSlabCertNumber(copy.slabCertNumber ?? "");
                  setAcquiredFrom(copy.acquiredFrom ?? "");
                  setAcquiredAt(
                    copy.acquiredAt
                      ? toLocalDateTimeInput(copy.acquiredAt)
                      : "",
                  );
                  setPurchasePrice(
                    copy.purchasePriceCents == null
                      ? ""
                      : (copy.purchasePriceCents / 100).toFixed(2),
                  );
                }}
              >
                {t("editPhysicalCopy")}
              </Button>
              <Button
                variant="subtle"
                isDisabled={
                  lend.isPending ||
                  returnCopy.isPending ||
                  (!copy.activeLoan && !borrowerName.trim())
                }
                onPress={() =>
                  copy.activeLoan
                    ? returnCopy.mutate(copy.id)
                    : lend.mutate(copy.id)
                }
              >
                {t(copy.activeLoan ? "returnCopy" : "lendCopy")}
              </Button>
              <Button
                variant="subtle"
                isDisabled={remove.isPending || !!copy.activeLoan}
                onPress={() => remove.mutate(copy.id)}
              >
                {t("remove")}
              </Button>
            </div>
          ) : null}
        </div>
      ))}
      {query.data?.data.length === 0 ? <p>{t("noPhysicalCopies")}</p> : null}
    </section>
  );
}
