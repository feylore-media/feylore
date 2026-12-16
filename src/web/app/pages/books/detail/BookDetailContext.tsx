import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useParams } from "react-router";
import type { BookDetail } from "@shared/books";
import type { ShelfPublic } from "@shared/shelves";
import { useAccountApi } from "../../../useAccountApi";
import { useBookDetail } from "../../../../hooks/books/useBookDetail";
import {
  useBookMetadataFetch,
  type MetadataFetchStatus,
} from "../../../../hooks/books/useBookMetadataFetch";

interface BookDetailContextValue {
  slug: string;
  book: BookDetail | null;
  shelves: ShelfPublic[];
  loading: boolean;
  error: string | null;
  refreshError: string | null;
  rating: number | null;
  setRating: (rating: number | null) => void;
  reload: () => void;
  updateBook: (patch: Partial<BookDetail>) => void;
  updateUserState: (patch: Partial<BookDetail["userState"]>) => void;
  toggleFavorite: () => Promise<void>;
  metadataFetchStatus: MetadataFetchStatus;
  physicalCopiesVersion: number;
  refreshPhysicalCopies: () => void;
}

const BookDetailContext = createContext<BookDetailContextValue | null>(null);

export function BookDetailProvider({ children }: { children: ReactNode }) {
  const accountApi = useAccountApi();
  const { slug: slugParam } = useParams<{ slug: string }>();
  const slug = slugParam ?? "";
  const {
    book,
    shelves,
    loading,
    error,
    refreshError,
    reload,
    updateBook,
    updateUserState,
  } = useBookDetail(slug);
  const { status: metadataFetchStatus } = useBookMetadataFetch(
    book?.representations.some((r) => r.files.length > 0) ? slug : undefined,
    {
      onComplete: reload,
    },
  );
  const [rating, setRatingState] = useState<number | null>(null);
  const [physicalCopiesVersion, setPhysicalCopiesVersion] = useState(0);

  useEffect(() => {
    if (book) setRatingState(book.userState.rating);
  }, [book]);

  const setRating = useCallback(
    (next: number | null) => {
      setRatingState(next);
      updateUserState({ rating: next });
    },
    [updateUserState],
  );

  const toggleFavorite = useCallback(async () => {
    if (!book) return;
    const next = !book.userState.favorite;
    await accountApi(`/books/${book.slug}/favorite`, {
      method: "PUT",
      body: JSON.stringify({ favorite: next }),
    });
    updateUserState({ favorite: next });
  }, [accountApi, book, updateUserState]);

  const refreshPhysicalCopies = useCallback(() => {
    setPhysicalCopiesVersion((version) => version + 1);
    reload();
  }, [reload]);

  const value = useMemo(
    () => ({
      slug,
      book,
      shelves,
      loading,
      error,
      refreshError,
      rating,
      setRating,
      reload,
      updateBook,
      updateUserState,
      toggleFavorite,
      metadataFetchStatus,
      physicalCopiesVersion,
      refreshPhysicalCopies,
    }),
    [
      slug,
      book,
      shelves,
      loading,
      error,
      refreshError,
      rating,
      setRating,
      reload,
      updateBook,
      updateUserState,
      toggleFavorite,
      metadataFetchStatus,
      physicalCopiesVersion,
      refreshPhysicalCopies,
    ],
  );

  return (
    <BookDetailContext.Provider value={value}>
      {children}
    </BookDetailContext.Provider>
  );
}

export function useBookDetailContext() {
  const ctx = useContext(BookDetailContext);
  if (!ctx) {
    throw new Error(
      "useBookDetailContext must be used within BookDetailProvider",
    );
  }
  return ctx;
}
