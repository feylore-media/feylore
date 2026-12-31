/**
 * Zero-dependency External Messaging Bridge v1 contracts.
 *
 * Future platform plugins (Telegram, Discord, Matrix, supported WhatsApp APIs)
 * implement `MessagingBridgeAdapterPort` and consume `MessagingService` as an
 * adapter — never as an independent conversation authority.
 */

export interface BridgeProviderCapabilities {
  providerKey: string;
  supportsEdits: boolean;
  supportsDeletes: boolean;
  supportsReactions: boolean;
  supportsReplies: boolean;
  supportsThreads: boolean;
  supportsPolls: boolean;
  maxMessageLength: number;
}

export interface BridgeOriginProvenance {
  providerKey: string;
  bridgeId: string;
  externalConversationId: string;
  externalActorId: string;
  externalDisplayName: string;
  externalMessageId: string;
}

export interface OutboundBridgeMediaCard {
  kind: string;
  title: string;
  subtitle?: string | null;
  publicUrl?: string | null;
}

export type MessagingBridgeCommand =
  | {
      type: "bridge.send";
      conversationId: string;
      messageId: string;
      senderDisplayName: string;
      text: string;
      replyToExternalMessageId?: string | null;
      mediaCard?: OutboundBridgeMediaCard | null;
    }
  | {
      type: "bridge.edit";
      conversationId: string;
      messageId: string;
      externalMessageId: string;
      text: string;
    }
  | {
      type: "bridge.delete";
      conversationId: string;
      messageId: string;
      externalMessageId: string;
    };

export interface MessagingBridgeAdapterPort {
  readonly capabilities: BridgeProviderCapabilities;
  deliverCommand(command: MessagingBridgeCommand): Promise<{
    externalMessageId?: string;
    deliveredAt: string;
  }>;
}

/**
 * Strips all private/unauthorized fields (fileId, storagePath, streamToken,
 * representationId, local filesystem paths) before any outbound bridge relay.
 */
export function sanitizeOutboundBridgeMediaCard(input: {
  kind: string;
  title: string;
  subtitle?: string | null;
  publicUrl?: string | null;
}): OutboundBridgeMediaCard {
  let safeUrl: string | null = null;
  if (input.publicUrl) {
    try {
      const parsed = new URL(input.publicUrl);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        safeUrl = parsed.toString();
      }
    } catch {
      safeUrl = null;
    }
  }
  return {
    kind: input.kind.slice(0, 48),
    title: input.title.slice(0, 200),
    subtitle: input.subtitle ? input.subtitle.slice(0, 200) : null,
    publicUrl: safeUrl,
  };
}
