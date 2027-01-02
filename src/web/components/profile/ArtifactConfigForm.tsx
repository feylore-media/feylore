import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  normalizeProfileArtifactType,
  type ProfileArtifactType,
} from "@shared/profile-platform";
import { api, formatApiError } from "../../app/api";
import { Button, Input, Select, TextArea } from "../primitives";
import { FormField, NumberField } from "../ui";
import { SettingsFeedbackBanner } from "../settings/SettingsScaffold";

interface ArtifactConfigFormProps {
  artifactId: string;
  artifactType: ProfileArtifactType;
  initialConfig: Record<string, unknown>;
  onSaved: () => Promise<void>;
}

/**
 * Structured per-artifact configuration controls replacing raw JSON textareas.
 */
export function ArtifactConfigForm({
  artifactId,
  artifactType,
  initialConfig,
  onSaved,
}: ArtifactConfigFormProps) {
  const { t } = useTranslation("settings");
  const normalized = normalizeProfileArtifactType(artifactType);

  const [quote, setQuote] = useState(
    typeof initialConfig.quote === "string" ? initialConfig.quote : "",
  );
  const [source, setSource] = useState(
    typeof initialConfig.source === "string" ? initialConfig.source : "",
  );
  const [limit, setLimit] = useState<number>(
    typeof initialConfig.limit === "number" ? initialConfig.limit : 6,
  );
  const [shelfId, setShelfId] = useState(
    typeof initialConfig.shelfId === "string" ? initialConfig.shelfId : "",
  );
  const [clubId, setClubId] = useState(
    typeof initialConfig.clubId === "string" ? initialConfig.clubId : "",
  );
  const [personId, setPersonId] = useState(
    typeof initialConfig.personId === "string" ? initialConfig.personId : "",
  );
  const [trackId, setTrackId] = useState(
    typeof initialConfig.trackId === "string" ? initialConfig.trackId : "",
  );
  const [caption, setCaption] = useState(
    typeof initialConfig.caption === "string" ? initialConfig.caption : "",
  );
  const [noteTitle, setNoteTitle] = useState(
    typeof initialConfig.title === "string" ? initialConfig.title : "",
  );
  const [noteBody, setNoteBody] = useState(
    typeof initialConfig.body === "string" ? initialConfig.body : "",
  );
  const [friendsLimit, setFriendsLimit] = useState<number>(
    typeof initialConfig.limit === "number" ? initialConfig.limit : 8,
  );
  const [shelves, setShelves] = useState<Array<{ id: string; name: string }>>(
    [],
  );
  const [clubs, setClubs] = useState<Array<{ id: string; name: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    if (normalized === "shelf") {
      void api<{ data: Array<{ id: string; name: string }> }>("/shelves")
        .then((res) => setShelves(Array.isArray(res.data) ? res.data : []))
        .catch(() => {});
    } else if (normalized === "club") {
      void api<{ data: Array<{ id: string; name: string }> }>("/clubs")
        .then((res) => setClubs(Array.isArray(res.data) ? res.data : []))
        .catch(() => {});
    }
  }, [normalized]);

  if (normalized === "obsessions" || normalized === "stats") {
    return null;
  }

  async function save() {
    setSaving(true);
    setFeedback(null);
    let nextConfig: Record<string, unknown> = {};
    if (normalized === "favorite-quote") {
      nextConfig = {
        ...(quote.trim() ? { quote: quote.trim() } : {}),
        ...(source.trim() ? { source: source.trim() } : {}),
      };
    } else if (
      normalized === "favorites" ||
      normalized === "currently-reading" ||
      normalized === "currently-listening" ||
      normalized === "currently-watching" ||
      normalized === "recent-five-star" ||
      normalized === "recent-activity" ||
      normalized === "journal-highlights"
    ) {
      nextConfig = { limit };
    } else if (normalized === "shelf") {
      nextConfig = shelfId ? { shelfId } : {};
    } else if (normalized === "club") {
      nextConfig = clubId ? { clubId } : {};
    } else if (normalized === "favorite-person") {
      nextConfig = personId.trim() ? { personId: personId.trim() } : {};
    } else if (normalized === "featured-friends") {
      nextConfig = { limit: Math.min(Math.max(friendsLimit, 1), 8) };
    } else if (normalized === "soundtrack") {
      nextConfig = {
        ...(trackId.trim() ? { trackId: trackId.trim() } : {}),
        ...(caption.trim() ? { caption: caption.trim() } : {}),
      };
    } else if (normalized === "custom-note") {
      nextConfig = {
        ...(noteTitle.trim() ? { title: noteTitle.trim() } : {}),
        ...(noteBody.trim() ? { body: noteBody.trim() } : {}),
      };
    }
    try {
      await api(`/profiles/me/artifacts/${artifactId}`, {
        method: "PATCH",
        body: JSON.stringify({ config: nextConfig }),
      });
      await onSaved();
      setFeedback({
        text: t("artifactConfigSaved", {
          defaultValue: "Configuration saved.",
        }),
        isError: false,
      });
    } catch (err) {
      setFeedback({
        text: formatApiError(
          err,
          t("artifactConfigError", {
            defaultValue: "Could not save configuration.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      style={{
        display: "grid",
        gap: "var(--space-2)",
        marginTop: "var(--space-2)",
      }}
    >
      {normalized === "favorite-quote" && (
        <>
          <FormField
            label={t("artifactQuote", { defaultValue: "Quote" })}
            htmlFor={`quote-${artifactId}`}
          >
            <TextArea
              id={`quote-${artifactId}`}
              rows={2}
              value={quote}
              onChange={(e) => setQuote(e.target.value)}
              placeholder="The Beauty of the House is immeasurable..."
            />
          </FormField>
          <FormField
            label={t("artifactQuoteSource", {
              defaultValue: "Source / Author",
            })}
            htmlFor={`source-${artifactId}`}
          >
            <Input
              id={`source-${artifactId}`}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="Susanna Clarke, Piranesi"
            />
          </FormField>
        </>
      )}

      {(normalized === "favorites" ||
        normalized === "currently-reading" ||
        normalized === "currently-listening" ||
        normalized === "currently-watching" ||
        normalized === "recent-five-star" ||
        normalized === "recent-activity" ||
        normalized === "journal-highlights") && (
        <NumberField
          label={t("artifactLimit", { defaultValue: "Maximum items shown" })}
          value={limit}
          onChange={setLimit}
          minValue={1}
          maxValue={normalized === "favorites" ? 12 : 10}
        />
      )}

      {normalized === "shelf" && (
        <FormField
          label={t("artifactShelf", { defaultValue: "Featured shelf" })}
          htmlFor={`shelf-${artifactId}`}
        >
          <Select
            id={`shelf-${artifactId}`}
            value={shelfId}
            onChange={(e) => setShelfId(e.target.value)}
          >
            <option value="">
              {t("artifactShelfAuto", {
                defaultValue: "Most recently updated non-private shelf",
              })}
            </option>
            {shelves.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </FormField>
      )}

      {normalized === "club" && (
        <FormField
          label={t("artifactClub", { defaultValue: "Featured club" })}
          htmlFor={`club-${artifactId}`}
        >
          <Select
            id={`club-${artifactId}`}
            value={clubId}
            onChange={(e) => setClubId(e.target.value)}
          >
            <option value="">
              {t("artifactClubAuto", { defaultValue: "Show joined clubs" })}
            </option>
            {clubs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </FormField>
      )}

      {normalized === "favorite-person" && (
        <FormField
          label={t("artifactPersonId", {
            defaultValue: "Favorite creator ID (optional)",
          })}
          htmlFor={`person-${artifactId}`}
        >
          <Input
            id={`person-${artifactId}`}
            value={personId}
            onChange={(e) => setPersonId(e.target.value)}
            placeholder={t("artifactPersonAuto", {
              defaultValue: "Leave blank to use top favorite author",
            })}
          />
        </FormField>
      )}

      {normalized === "featured-friends" && (
        <NumberField
          label={t("artifactFriendsLimit", {
            defaultValue: "Maximum friends shown (up to 8)",
          })}
          value={friendsLimit}
          onChange={setFriendsLimit}
          minValue={1}
          maxValue={8}
        />
      )}

      {normalized === "soundtrack" && (
        <>
          <FormField
            label={t("artifactSoundtrackTrack", {
              defaultValue: "Track ID",
            })}
            htmlFor={`track-${artifactId}`}
          >
            <Input
              id={`track-${artifactId}`}
              value={trackId}
              onChange={(e) => setTrackId(e.target.value)}
              placeholder="Track UUID from your Music library"
            />
          </FormField>
          <FormField
            label={t("artifactSoundtrackCaption", {
              defaultValue: "Caption (optional)",
            })}
            htmlFor={`caption-${artifactId}`}
          >
            <Input
              id={`caption-${artifactId}`}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Late night reading soundtrack"
            />
          </FormField>
        </>
      )}

      {normalized === "custom-note" && (
        <>
          <FormField
            label={t("artifactNoteTitle", {
              defaultValue: "Heading (optional)",
            })}
            htmlFor={`note-title-${artifactId}`}
          >
            <Input
              id={`note-title-${artifactId}`}
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              maxLength={80}
              placeholder="What I'm looking for"
            />
          </FormField>
          <FormField
            label={t("artifactNoteBody", { defaultValue: "Note" })}
            htmlFor={`note-body-${artifactId}`}
          >
            <TextArea
              id={`note-body-${artifactId}`}
              rows={3}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              maxLength={600}
              placeholder="Share a short reading manifesto or library note..."
            />
          </FormField>
        </>
      )}

      <div>
        <Button type="button" disabled={saving} onClick={() => void save()}>
          {saving
            ? t("saving", { defaultValue: "Saving…" })
            : t("saveConfig", { defaultValue: "Save config" })}
        </Button>
      </div>
      {feedback && (
        <SettingsFeedbackBanner
          message={feedback.text}
          isError={feedback.isError}
        />
      )}
    </div>
  );
}
