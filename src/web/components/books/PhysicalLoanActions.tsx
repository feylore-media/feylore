import styles from "./physical-media.module.css";
import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { PhysicalCopyLoanPublic, PhysicalCopyPublic } from "@shared/books";
import { api } from "../../app/api";
import { Button, Input } from "../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/Dialog";

function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
export function PhysicalLoanActions({
  copy,
  onChanged,
}: {
  copy: PhysicalCopyPublic;
  onChanged: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation("books");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [borrower, setBorrower] = useState("");
  const [lent, setLent] = useState(today());
  const [expected, setExpected] = useState("");
  const [notes, setNotes] = useState("");
  const [history, setHistory] = useState<PhysicalCopyLoanPublic[] | null>(null);
  const formatDate = (value: string) =>
    new Date(value).toLocaleDateString(i18n.language);
  async function mutate(action: "lend" | "return", event?: FormEvent) {
    event?.preventDefault();
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    setError(null);
    try {
      await api(`/books/physical-copies/${copy.id}/${action}`, {
        method: "POST",
        ...(action === "lend"
          ? {
              body: JSON.stringify({
                borrowerName: borrower,
                lentAt: new Date(`${lent}T12:00:00`).toISOString(),
                expectedReturnAt: expected
                  ? new Date(`${expected}T12:00:00`).toISOString()
                  : null,
                notes: notes || null,
              }),
            }
          : {}),
      });
      setOpen(false);
      setHistory(null);
      await onChanged();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("physicalCopySaveError"),
      );
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  async function loadHistory() {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ data: PhysicalCopyLoanPublic[] }>(
        `/books/physical-copies/${copy.id}/loans`,
      );
      setHistory(result.data);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("physicalCopiesLoadError"),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) setOpen(value);
      }}
    >
      <div>
        {error && <p role="alert">{error}</p>}
        {copy.activeLoan && (
          <p role="status">
            {t("loanActive", {
              borrower: copy.activeLoan.borrowerName,
              date: formatDate(copy.activeLoan.lentAt),
            })}
            {copy.activeLoan.expectedReturnAt &&
              ` · ${t("loanExpectedValue", { date: formatDate(copy.activeLoan.expectedReturnAt) })}`}
          </p>
        )}
        {copy.activeLoan ? (
          <Button
            type="button"
            disabled={busy}
            onClick={() => void mutate("return")}
          >
            {t("loanReturn")}
          </Button>
        ) : (
          <DialogTrigger asChild>
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                setLent(today());
                setBorrower("");
                setExpected("");
                setNotes("");
              }}
            >
              {t("loanCheckout")}
            </Button>
          </DialogTrigger>
        )}
        <Button
          type="button"
          disabled={busy}
          onClick={() => (history ? setHistory(null) : void loadHistory())}
        >
          {t("loanHistory")}
        </Button>
        {history && (
          <ul>
            {history.map((loan) => (
              <li key={loan.id}>
                {t("loanActive", {
                  borrower: loan.borrowerName,
                  date: formatDate(loan.lentAt),
                })}
                {loan.returnedAt &&
                  ` · ${t("loanReturnedValue", { date: formatDate(loan.returnedAt) })}`}
                {loan.notes && <p>{loan.notes}</p>}
              </li>
            ))}
          </ul>
        )}
        <DialogContent aria-label={t("loanCheckout")}>
          <DialogHeader>
            <DialogTitle>{t("loanCheckout")}</DialogTitle>
          </DialogHeader>
          <form
            className={styles.form}
            onSubmit={(event) => void mutate("lend", event)}
          >
            <DialogBody>
              <div className={styles.fields}>
                {error && <p role="alert">{error}</p>}
                <label>
                  {t("loanBorrower")}
                  <Input
                    required
                    maxLength={250}
                    value={borrower}
                    disabled={busy}
                    onChange={(e) => setBorrower(e.target.value)}
                  />
                </label>
                <label>
                  {t("loanDate")}
                  <Input
                    required
                    type="date"
                    value={lent}
                    disabled={busy}
                    onChange={(e) => setLent(e.target.value)}
                  />
                </label>
                <label>
                  {t("loanExpected")}
                  <Input
                    type="date"
                    min={lent}
                    value={expected}
                    disabled={busy}
                    onChange={(e) => setExpected(e.target.value)}
                  />
                </label>
                <label>
                  {t("loanNote")}
                  <Input
                    maxLength={2000}
                    value={notes}
                    disabled={busy}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </label>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button type="submit" variant="primary" disabled={busy}>
                {t("loanCheckout")}
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                {t("cancel")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </div>
    </Dialog>
  );
}
