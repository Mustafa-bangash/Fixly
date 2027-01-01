import { lockProviderAccess } from "./providerModerationPolicy.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import {
  getAccessibleConversation,
  assertCanSendMessage,
} from "./conversationService.js";
import { assertPreBidMessagePrivacy } from "./preBidMessagePolicy.js";

const MAX_MESSAGE_LENGTH = 5000;
const DEFAULT_MESSAGE_LIMIT = 50;

/**
 * Send and save a message in a private conversation.
 */
export async function sendMessage({
  conversationId,
  userId,
  role,
  content,
  notifyInbox,
  tokenVersion,
  expiresAt,
}) {
  if (!conversationId) {
    throw new AppError("Conversation ID is required", 400);
  }

  if (typeof content !== "string" || !content.trim()) {
    throw new AppError("Message content is required", 400);
  }

  const cleanContent = content.trim();

  if (cleanContent.length > MAX_MESSAGE_LENGTH) {
    throw new AppError(
      `Message cannot exceed ${MAX_MESSAGE_LENGTH} characters`,
      400,
    );
  }

  for (let attempt = 1; ; attempt++) {
    try {
      const { message, recipientId } = await prisma.$transaction(async (tx) => {
        const access = { conversationId, userId, role };
        const { requestId } = await getAccessibleConversation(access, tx);
        // A Job insert takes a foreign-key lock on its RepairRequest. FOR UPDATE
        // conflicts with that lock and with request status updates. Read again
        // after acquiring both locks so a waiting send sees committed changes.
        await tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${requestId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "Conversation" WHERE id = ${conversationId} FOR UPDATE`;
        const conversation = await getAccessibleConversation(access, tx);
        const booked = assertCanSendMessage(conversation);
        const state = await lockProviderAccess(tx, conversation.providerId,
          role === "PROVIDER" ? tokenVersion : undefined, { allowHard: role === "CUSTOMER" && booked, expiresAt });
        if (!booked && state !== "ACTIVE") throw new AppError("This conversation is read-only", 403);

        if (!booked) {
          assertPreBidMessagePrivacy(cleanContent);
          if (role === "PROVIDER") {
            // The unique request/provider conversation owns all initial messages.
            const customerMessage = await tx.message.findFirst({
              where: { conversationId, senderId: conversation.customerId },
              select: { id: true },
            });
            const providerMessage = !customerMessage && await tx.message.findFirst({
              where: { conversationId, senderId: userId },
              select: { id: true },
            });
            if (providerMessage) {
              throw new AppError("Wait for the customer to reply before sending another message.", 403);
            }
          }
        }

        // Keep the inbox timestamp and the message in the same transaction.
        await tx.conversation.update({
          where: { id: conversationId },
          data: { updatedAt: new Date() },
        });

        const message = await tx.message.create({
          data: { conversationId, senderId: userId, content: cleanContent, customerUnread: role === "PROVIDER", providerUnread: role === "CUSTOMER" },
          omit: { customerUnread: true, providerUnread: true },
          include: {
            sender: {
              select: { id: true, fullName: true, profilePhotoUrl: true },
            },
          },
        });
        return { message, recipientId: role === "PROVIDER" ? conversation.customerId : conversation.providerId };
      }, { isolationLevel: "ReadCommitted" });
      notifyInbox?.(recipientId);
      return message;
    } catch (error) {
      if (error?.code !== "P2034") throw error;
      if (attempt === 3) throw new AppError("Unable to send the message right now. Please try again.", 503);
    }
  }
}

/**
 * Retrieve the latest messages in a conversation.
 * Only conversation participants can read its history.
 */
export async function getConversationMessages({
  conversationId,
  userId,
  role,
  limit = DEFAULT_MESSAGE_LIMIT,
  before,
}) {
  if (!conversationId) {
    throw new AppError("Conversation ID is required", 400);
  }

  const conversation = await getAccessibleConversation({
    conversationId,
    userId,
    role,
  });

  // Keep the limit within a reasonable range.
  const safeLimit = Number.isInteger(Number(limit))
    ? Math.min(Math.max(Number(limit), 1), 100)
    : DEFAULT_MESSAGE_LIMIT;

  let older;
  if (before !== undefined) {
    if (typeof before !== 'string' || !before) throw new AppError('Invalid history cursor');
    const anchor = await prisma.message.findFirst({
      where: { conversationId, id: before }, select: { sentAt: true },
    });
    if (!anchor) throw new AppError('Message unavailable', 404);
    older = [{ sentAt: { lt: anchor.sentAt } }, { sentAt: anchor.sentAt, id: { lt: before } }];
  }
  const messages = await prisma.message.findMany({
    omit: { customerUnread: role !== 'CUSTOMER', providerUnread: role !== 'PROVIDER' },
    where: {
      conversationId: conversation.id,
      ...(older && { OR: older }),
    },
    orderBy: [
      { sentAt: "desc" },
      { id: "desc" },
    ],
    take: safeLimit,
    include: {
      sender: {
        select: {
          id: true,
          fullName: true,
          profilePhotoUrl: true,
        },
      },
    },
  });

  // Return messages from oldest to newest for chat interfaces.
  return messages.reverse();
}
