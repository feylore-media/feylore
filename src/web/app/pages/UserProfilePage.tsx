import { useParams } from "react-router";
import { ProfileView } from "../../components/profile/ProfileView";

export function UserProfilePage() {
  const { handle } = useParams<{ handle: string }>();
  if (!handle) return null;
  return <ProfileView handle={handle} />;
}
