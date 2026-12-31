import type { TFunction } from "i18next";
import type { ClubContext } from "@shared/clubs";

export interface ClubTerminology {
  currentSelectionTab: string;
  currentSelectionTitle: string;
  discussionRoomTitle: string;
  historyTitle: string;
  completedVerb: string;
  supportsWatchParty: boolean;
}

export function getClubTerminology(
  context: ClubContext,
  t: TFunction<"clubs">,
): ClubTerminology {
  switch (context) {
    case "book":
    case "comics":
      return {
        currentSelectionTab: t("tabCurrentRead"),
        currentSelectionTitle: t("currentlyReading"),
        discussionRoomTitle: t("tabDiscussions"),
        historyTitle: t("readHistoryTitle", { defaultValue: "Read history" }),
        completedVerb: t("finishedReading", {
          defaultValue: "Finished reading",
        }),
        supportsWatchParty: false,
      };
    case "video":
      return {
        currentSelectionTab: t("tabCurrentWatch", {
          defaultValue: "Current Watch",
        }),
        currentSelectionTitle: t("currentlyWatching"),
        discussionRoomTitle: t("watchRoomTitle", {
          defaultValue: "Watch Room",
        }),
        historyTitle: t("watchHistoryTitle", { defaultValue: "Watch history" }),
        completedVerb: t("finishedWatching", {
          defaultValue: "Finished watching",
        }),
        supportsWatchParty: true,
      };
    case "audiobook":
    case "music":
    case "podcast":
      return {
        currentSelectionTab: t("tabCurrentListen", {
          defaultValue: "Current Listen",
        }),
        currentSelectionTitle: t("currentlyListening"),
        discussionRoomTitle: t("listeningRoomTitle", {
          defaultValue: "Listening Room",
        }),
        historyTitle: t("listeningHistoryTitle", {
          defaultValue: "Listening history",
        }),
        completedVerb: t("finishedListening", {
          defaultValue: "Finished listening",
        }),
        supportsWatchParty: false,
      };
    case "general":
    default:
      return {
        currentSelectionTab: t("tabCurrentSelection", {
          defaultValue: "Current Selection",
        }),
        currentSelectionTitle: t("currentWorkLabel"),
        discussionRoomTitle: t("tabDiscussions"),
        historyTitle: t("selectionHistoryTitle", {
          defaultValue: "Selection history",
        }),
        completedVerb: t("completed", { defaultValue: "Completed" }),
        supportsWatchParty: true,
      };
  }
}
