import { useCallback, useEffect, useRef, useState } from "react";
import { useJobPoll } from "../../app/useJobPoll";
import { api } from "../../app/api";
import { usePermission } from "../../app/auth-context";
import { PERMISSIONS } from "@shared/permissions";

export type MetadataFetchStatus = "idle" | "fetching" | "done" | "error";

interface UseBookMetadataFetchOptions {
  onComplete?: () => void;
}

export function useBookMetadataFetch(
  slug: string | undefined,
  options: UseBookMetadataFetchOptions = {},
) {
  const canWrite = usePermission(PERMISSIONS.BOOKS_WRITE);
  const [status, setStatus] = useState<MetadataFetchStatus>("idle");
  const [jobId, setJobId] = useState<string | null>(null);
  const fetchedRef = useRef<string | null>(null);
  const onCompleteRef = useRef(options.onComplete);
  onCompleteRef.current = options.onComplete;

  const { status: jobStatus } = useJobPoll(jobId, {
    onComplete: () => {
      setStatus("done");
      onCompleteRef.current?.();
    },
  });

  useEffect(() => {
    if (jobStatus === "failed" || jobStatus === "cancelled") {
      setStatus("error");
    }
  }, [jobStatus]);

  useEffect(() => {
    if (status !== "fetching") return;

    const timeout = setTimeout(() => {
      if (jobStatus === "queued" || jobStatus === null) {
        setStatus("done");
        onCompleteRef.current?.();
      }
    }, 60_000);

    return () => clearTimeout(timeout);
  }, [status, jobStatus]);

  const triggerFetch = useCallback(() => {
    if (!slug || !canWrite) return;
    setStatus("fetching");
    setJobId(null);
    void api<{ data: { jobId: string } }>(`/books/${slug}/metadata/fetch`, {
      method: "POST",
    })
      .then((res) => {
        setJobId(res.data.jobId);
      })
      .catch(() => setStatus("error"));
  }, [slug, canWrite]);

  useEffect(() => {
    if (!slug || fetchedRef.current === slug) return;
    fetchedRef.current = slug;
    triggerFetch();
  }, [slug, triggerFetch]);

  return { status, triggerFetch };
}
