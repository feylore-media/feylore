import { Navigate } from "react-router";

/** Compatibility route: Add Media is opened from the global shell button. */
export function AddContentPage() {
  return <Navigate to="/" replace />;
}
