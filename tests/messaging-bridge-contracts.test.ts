import { describe, expect, it } from "vitest";
import {
  createDirectConversationSchema,
  createGroupConversationSchema,
  sendMessageSchema,
} from "../src/shared/messaging.js";
import { sanitizeOutboundBridgeMediaCard } from "../src/shared/messaging/bridge-v1/index.js";

describe("Messaging contracts & bridge-v1 boundary", () => {
  it("validates direct/group conversation and message inputs", () => {
    const u1 = "11111111-1111-4111-8111-111111111111";
    expect(
      createDirectConversationSchema.parse({ targetUserId: u1 }).targetUserId,
    ).toBe(u1);
    expect(
      createGroupConversationSchema.parse({
        title: "Sci-Fi Circle",
        participantUserIds: [u1],
      }).title,
    ).toBe("Sci-Fi Circle");
    expect(() => sendMessageSchema.parse({ body: "   " })).toThrow();
    expect(
      sendMessageSchema.parse({
        body: "",
        poll: { question: "Next book?", options: ["Dune", "Piranesi"] },
      }).poll?.options,
    ).toEqual(["Dune", "Piranesi"]);
  });

  it("strips unsafe URLs and internal fields when sanitizing bridge media cards", () => {
    const clean = sanitizeOutboundBridgeMediaCard({
      kind: "work",
      title: "The Left Hand of Darkness",
      subtitle: "Ursula K. Le Guin",
      publicUrl: "https://feylore.example/books/left-hand",
    });
    expect(clean.publicUrl).toBe("https://feylore.example/books/left-hand");

    const unsafe = sanitizeOutboundBridgeMediaCard({
      kind: "work",
      title: "Secret",
      publicUrl: "file:///C:/private/file.epub",
    });
    expect(unsafe.publicUrl).toBeNull();
  });
});
