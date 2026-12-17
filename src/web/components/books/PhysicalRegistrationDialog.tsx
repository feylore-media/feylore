import styles from "./physical-media.module.css";
import { uuidv7 } from "uuidv7";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import type {
  PhysicalCandidate,
  PhysicalCopyDetails,
} from "@shared/physical-registration";
import { normalizeBookIsbn } from "@shared/isbn";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../app/api";
import { usePermission } from "../../app/auth-context";
import { Button, Input, Select } from "../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/Dialog";
import { Disclosure } from "../ui";
import { PhysicalCopyFields } from "./PhysicalCopyFields";

const Scanner = lazy(() => import("../scanner/IdentifierScanner"));

export function PhysicalRegistrationDialog({
  open,
  onOpenChange,
  showTrigger = true,
  embedded = false,
  initial,
  onRegistered,
  hideTrigger = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  showTrigger?: boolean;
  embedded?: boolean;
  initial?: PhysicalCandidate;
  onRegistered?: () => void;
  hideTrigger?: boolean;
}) {
  const { t } = useTranslation("books");
  const navigate = useNavigate();
  const canReference = usePermission(PERMISSIONS.MEDIA_REFERENCE_CREATE);
  const canEdition = usePermission(PERMISSIONS.BOOKS_WRITE);
  const [isbn, setIsbn] = useState("");
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [candidates, setCandidates] = useState<PhysicalCandidate[]>([]);
  const [selected, setSelected] = useState<PhysicalCandidate | null>(null);
  const [searched, setSearched] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const retryId = useRef("");
  const sessionGeneration = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [copy, setCopy] = useState<PhysicalCopyDetails>({});
  const [locations, setLocations] = useState<string[]>([]);
  const [newEdition, setNewEdition] = useState(false);
  const [editionLabel, setEditionLabel] = useState("");
  const [editionIsbn, setEditionIsbn] = useState("");

  useEffect(() => {
    if (!open) return;
    sessionGeneration.current += 1;
    // randomUUID is unavailable on unsecured LAN origins; getRandomValues-backed
    // UUID generation still permits manual registration there.
    retryId.current = uuidv7();
    setSelected(initial ?? null);
    setCandidates([]);
    setSearched(false);
    setCopy({});
    setError(null);
    setScanning(false);
    setNewEdition(false);
    setEditionLabel("");
    setEditionIsbn("");
    setTitle("");
    setAuthor("");
    setIsbn("");
    let active = true;
    void api<{ data: string[] }>("/books/physical-registration/locations")
      .then((r) => {
        if (active) setLocations(r.data);
      })
      .catch(() => {
        if (active) setLocations([]);
      });
    return () => {
      sessionGeneration.current += 1;
      active = false;
    };
  }, [open, initial]);

  async function search(providers: boolean) {
    if (busyRef.current) return;
    const normalized = isbn ? normalizeBookIsbn(isbn) : undefined;
    if (isbn && !normalized) {
      setError(t("registrationInvalidIsbn"));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await api<{
        data: {
          candidates: PhysicalCandidate[];
          providers: { outcome: string }[];
        };
      }>("/books/physical-registration/search", {
        method: "POST",
        body: JSON.stringify({
          isbn: normalized,
          title: title || undefined,
          author: author || undefined,
          providers,
        }),
      });
      setCandidates(response.data.candidates);
      setSearched(true);
      if (
        providers &&
        response.data.providers.some((p) =>
          ["failed", "unavailable"].includes(p.outcome),
        )
      )
        setError(t("registrationProviderUnavailable"));
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("physicalCopySaveError"),
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function register(event: FormEvent) {
    event.preventDefault();
    if (!selected || busyRef.current) return;
    busyRef.current = true;
    const registrationSession = sessionGeneration.current;
    setBusy(true);
    onRegistrationBusyChange?.(true);
    setError(null);
    try {
      const result = await api<{ data: { slug: string } }>(
        "/books/physical-registration",
        {
          method: "POST",
          body: JSON.stringify({
            copyId: retryId.current,
            ...(selected.workId
              ? { workId: selected.workId }
              : {
                  reference: {
                    title: selected.title,
                    authors: selected.authors,
                  },
                }),
            copy,
            ...(newEdition
              ? {
                  newEdition: {
                    label: editionLabel,
                    isbn: editionIsbn || undefined,
                  },
                }
              : {}),
          }),
        },
      );
      if (registrationSession !== sessionGeneration.current) return;
      onOpenChange(false);
      onRegistered?.();
      if (!initial) navigate(`/books/${result.data.slug}`);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("physicalCopySaveError"),
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
      onRegistrationBusyChange?.(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) {
          setScanning(false);
          onOpenChange(value);
        }
      }}
    >
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button type="button">{t("registerPhysicalCopy")}</Button>
        </DialogTrigger>
      )}
      <DialogContent aria-label={t("registerPhysicalCopy")}>
        <DialogHeader>
          <DialogTitle>{t("registerPhysicalCopy")}</DialogTitle>
        </DialogHeader>
        <form
          className={styles.form}
          onSubmit={
            selected
              ? (event) => void register(event)
              : (event) => {
                  event.preventDefault();
                  void search(false);
                }
          }
        >
          <DialogBody>
            <div className={styles.fields}>
              {error && <p role="alert">{error}</p>}
              {!selected ? (
                <>
                  <label htmlFor="physical-isbn">
                    {t("registrationIsbn")}
                    <Input
                      id="physical-isbn"
                      value={isbn}
                      maxLength={80}
                      disabled={busy}
                      onChange={(e) => setIsbn(e.target.value)}
                    />
                  </label>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => setScanning(!scanning)}
                  >
                    {t("scannerOpen")}
                  </Button>
                  {scanning && (
                    <Suspense fallback={<p>{t("loading")}</p>}>
                      <Scanner
                        onClose={() => setScanning(false)}
                        onDetected={(raw) => {
                          setScanning(false);
                          const value = normalizeBookIsbn(raw);
                          if (value) {
                            setIsbn(value);
                            setError(null);
                          } else setError(t("registrationInvalidIsbn"));
                        }}
                      />
                    </Suspense>
                  )}
                  <label htmlFor="physical-title">
                    {t("registrationTitle")}
                    <Input
                      id="physical-title"
                      value={title}
                      maxLength={250}
                      disabled={busy}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                  <label htmlFor="physical-author">
                    {t("registrationAuthor")}
                    <Input
                      id="physical-author"
                      value={author}
                      maxLength={250}
                      disabled={busy}
                      onChange={(e) => setAuthor(e.target.value)}
                    />
                  </label>
                  <Button
                    type="submit"
                    disabled={busy || (!isbn && title.trim().length < 2)}
                  >
                    {t("registrationSearchLocal")}
                  </Button>
                  {searched && (
                    <>
                      <p role="status">
                        {t("registrationResults", { count: candidates.length })}
                      </p>
                      <ul className={styles.candidates}>
                        {candidates.map((candidate, i) => (
                          <li key={i}>
                            <Button
                              type="button"
                              disabled={
                                busy || (!candidate.workId && !canReference)
                              }
                              onClick={() => {
                                setSelected(candidate);
                                setNewEdition(false);
                                setEditionLabel(candidate.edition ?? "");
                                setEditionIsbn(candidate.isbn ?? "");
                              }}
                            >
                              {candidate.title} — {candidate.authors.join(", ")}{" "}
                              ({candidate.source})
                              {[candidate.isbn, candidate.edition].filter(
                                Boolean,
                              ).length > 0 && (
                                <span>
                                  {" "}
                                  ·{" "}
                                  {[candidate.isbn, candidate.edition]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </span>
                              )}
                            </Button>
                          </li>
                        ))}
                      </ul>
                      <Button
                        type="button"
                        disabled={busy}
                        onClick={() => void search(true)}
                      >
                        {t("registrationSearchProviders")}
                      </Button>
                    </>
                  )}
                  {canReference && (
                    <Button
                      type="button"
                      disabled={busy || !title.trim()}
                      onClick={() =>
                        setSelected({
                          title: title.trim(),
                          authors: author.trim() ? [author.trim()] : [],
                          source: "manual",
                          manifestations: [],
                        })
                      }
                    >
                      {t("registrationManual")}
                    </Button>
                  )}
                  {!canReference && (
                    <p>{t("registrationReferencePermission")}</p>
                  )}
                </>
              ) : (
                <>
                  <p>{t("registrationConfirm")}</p>
                  <p>
                    {selected.title} — {selected.authors.join(", ")}
                  </p>
                  {(selected.isbn || selected.edition) && (
                    <p>
                      {[selected.isbn, selected.edition]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                  <label htmlFor="register-manifestation">
                    {t("physicalManifestation")}
                  </label>
                  <Select
                    id="register-manifestation"
                    value={newEdition ? "new" : (copy.manifestationId ?? "")}
                    disabled={busy}
                    onChange={(e) => {
                      setNewEdition(e.target.value === "new");
                      setCopy({
                        ...copy,
                        manifestationId:
                          e.target.value && e.target.value !== "new"
                            ? e.target.value
                            : null,
                      });
                    }}
                  >
                    <option value="">{t("physicalEditionUnknown")}</option>
                    {selected.manifestations.map((m) => (
                      <option key={m.id} value={m.id}>
                        {[m.label, m.externalId].filter(Boolean).join(" · ") ||
                          t("physicalEditionUnknown")}
                      </option>
                    ))}
                    {canEdition && (
                      <option value="new">{t("registrationNewEdition")}</option>
                    )}
                  </Select>
                  {newEdition && (
                    <>
                      <label>
                        {t("registrationEditionLabel")}
                        <Input
                          required
                          maxLength={250}
                          value={editionLabel}
                          disabled={busy}
                          onChange={(e) => setEditionLabel(e.target.value)}
                        />
                      </label>
                      <label>
                        {t("registrationIsbn")}
                        <Input
                          value={editionIsbn}
                          maxLength={80}
                          disabled={busy}
                          onChange={(e) => setEditionIsbn(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                  <Disclosure title={t("registrationCopyDetails")}>
                    <PhysicalCopyFields
                      value={copy}
                      onChange={setCopy}
                      locations={locations}
                      disabled={busy}
                    />
                  </Disclosure>
                  {!initial && (
                    <Button
                      type="button"
                      disabled={busy || (!candidate.workId && !canReference)}
                      onClick={() => {
                        setSelected(candidate);
                        setNewEdition(false);
                        setEditionLabel(candidate.edition ?? "");
                        setEditionIsbn(candidate.isbn ?? "");
                      }}
                    >
                      {candidate.title} — {candidate.authors.join(", ")} (
                      {candidate.source})
                      {[candidate.isbn, candidate.edition].filter(Boolean)
                        .length > 0 && (
                        <span>
                          {" "}
                          ·{" "}
                          {[candidate.isbn, candidate.edition]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      )}
                    </Button>
                  </li>
                ))}
              </ul>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void search(true)}
              >
                {t("registrationSearchProviders")}
              </Button>
            </>
          )}
          {canReference && (
            <Button
              type="button"
              disabled={busy || !title.trim()}
              onClick={() =>
                setSelected({
                  title: title.trim(),
                  authors: author.trim() ? [author.trim()] : [],
                  source: "manual",
                  manifestations: [],
                })
              }
            >
              {t("registrationManual")}
            </Button>
          )}
          {!canReference && <p>{t("registrationReferencePermission")}</p>}
        </>
      ) : (
        <>
          <p>{t("registrationConfirm")}</p>
          <p>
            {selected.title} — {selected.authors.join(", ")}
          </p>
          {(selected.isbn || selected.edition) && (
            <p>
              {[selected.isbn, selected.edition].filter(Boolean).join(" · ")}
            </p>
          )}
          <label htmlFor="register-manifestation">
            {t("physicalManifestation")}
          </label>
          <Select
            id="register-manifestation"
            value={newEdition ? "new" : (copy.manifestationId ?? "")}
            disabled={busy}
            onChange={(e) => {
              setNewEdition(e.target.value === "new");
              setCopy({
                ...copy,
                manifestationId:
                  e.target.value && e.target.value !== "new"
                    ? e.target.value
                    : null,
              });
            }}
          >
            <option value="">{t("physicalEditionUnknown")}</option>
            {selected.manifestations.map((m) => (
              <option key={m.id} value={m.id}>
                {[m.label, m.externalId].filter(Boolean).join(" · ") ||
                  t("physicalEditionUnknown")}
              </option>
            ))}
            {canEdition && (
              <option value="new">{t("registrationNewEdition")}</option>
            )}
          </Select>
          {newEdition && (
            <>
              <label>
                {t("registrationEditionLabel")}
                <Input
                  required
                  maxLength={250}
                  value={editionLabel}
                  disabled={busy}
                  onChange={(e) => setEditionLabel(e.target.value)}
                />
              </label>
              <label>
                {t("registrationIsbn")}
                <Input
                  value={editionIsbn}
                  maxLength={80}
                  disabled={busy}
                  onChange={(e) => setEditionIsbn(e.target.value)}
                />
              </label>
            </>
          )}
          <details>
            <summary>{t("registrationCopyDetails")}</summary>
            <PhysicalCopyFields
              value={copy}
              onChange={setCopy}
              locations={locations}
              disabled={busy}
            />
          </details>
          {!initial && (
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                setSelected(null);
                setNewEdition(false);
                setCopy({});
              }}
            >
              {t("registrationChooseAgain")}
            </Button>
          )}
        </>
      )}
    </div>
  );
  const registrationActions = (
    <>
      {selected && (
        <Button type="submit" variant="primary" disabled={busy}>
          {t("registerPhysicalCopy")}
        </Button>
      )}
      <Button type="button" disabled={busy} onClick={() => onOpenChange(false)}>
        {t("cancel")}
      </Button>
    </>
  );
  const submitForm = (inline: boolean) => (
    <form
      className={inline ? styles.inlineForm : styles.form}
      onSubmit={
        selected
          ? (event) => void register(event)
          : (event) => {
              event.preventDefault();
              void search(false);
            }
      }
    >
      {inline ? (
        registrationFields
      ) : (
        <DialogBody>{registrationFields}</DialogBody>
      )}
      {inline ? (
        <div className={styles.inlineFooter}>{registrationActions}</div>
      ) : (
        <DialogFooter>{registrationActions}</DialogFooter>
      )}
    </form>
  );

  return (
    <Dialog
      open={embedded ? false : open}
      onOpenChange={(value) => {
        if (!busy) {
          setScanning(false);
          onOpenChange(value);
        }
      }}
    >
      {!embedded && showTrigger ? (
        <DialogTrigger asChild>
          <Button type="button">{t("registerPhysicalCopy")}</Button>
        </DialogTrigger>
      ) : null}
      {embedded ? (
        open ? (
          submitForm(true)
        ) : null
      ) : (
        <DialogContent aria-label={t("registerPhysicalCopy")}>
          <DialogHeader>
            <DialogTitle>{t("registerPhysicalCopy")}</DialogTitle>
          </DialogHeader>
          {submitForm(false)}
        </DialogContent>
      )}
    </Dialog>
  );
}
