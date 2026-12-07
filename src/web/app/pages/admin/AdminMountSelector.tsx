import { useEffect, useState } from "react";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import styles from "./admin-configuration.module.css";

type Mount = { id: string; name: string; kind: string };
function useMounts() {
  const allowed = usePermission(PERMISSIONS.STORAGE_READ);
  const [mounts, setMounts] = useState<Mount[]>([]);
  useEffect(() => {
    if (allowed)
      void api<{ data: Mount[] }>("/storage/locations")
        .then(({ data }) => setMounts(data))
        .catch(() => setMounts([]));
  }, [allowed]);
  return { allowed, mounts };
}

export function AdminMountSelect({
  value,
  onChange,
  label = "Source mount",
  emptyLabel = "Any mount",
  disabled = false,
  managedOnly = false,
}: {
  label?: string;
  emptyLabel?: string;
  disabled?: boolean;
  managedOnly?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const { allowed, mounts } = useMounts();
  return (
    <label className={styles.field}>
      {label}
      <select
        value={value}
        disabled={!allowed || disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{emptyLabel}</option>
        {mounts
          .filter((mount) => !managedOnly || mount.kind === "managed")
          .map((mount) => (
            <option key={mount.id} value={mount.id}>
              {mount.name} ({mount.kind})
            </option>
          ))}
      </select>
      {!allowed && (
        <span className={styles.hint}>
          Storage read permission required to select a mount.
        </span>
      )}
    </label>
  );
}

export function AdminMountMultiSelect({
  value,
  disabled,
  onChange,
}: {
  value: string[];
  disabled: boolean;
  onChange: (value: string[]) => void;
}) {
  const { allowed, mounts } = useMounts();
  return (
    <fieldset disabled={disabled || !allowed}>
      <legend>Eligible source mounts (none means all)</legend>
      {!allowed && (
        <p className={styles.hint}>
          Storage read permission required to change mount assignments.
        </p>
      )}
      {mounts.map((mount) => (
        <label key={mount.id}>
          <input
            type="checkbox"
            checked={value.includes(mount.id)}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...value, mount.id]
                  : value.filter((id) => id !== mount.id),
              )
            }
          />{" "}
          {mount.name} ({mount.kind})
        </label>
      ))}
    </fieldset>
  );
}
