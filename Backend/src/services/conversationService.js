import { lockProviderAccess } from "./providerModerationPolicy.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { requestServiceSelect, withServiceDisplay } from "./marketplaceCatalog.js";
import { eligibleCategoryIds, isRepairRequestId, providerRequestEligibility } from "./providerRequestEligibility.js";

/**
 * Create or retrieve a private conversation between a customer
 * and a service provider for a particular repair request.
 */
export async function createOrGetConversation({
  requestId,
  providerId,
  userId,
  role,
  tokenVersion,
  expiresAt,
}) {
  if (!userId || !role) {
    throw new AppError("Authentication required", 401);
  }
  if (!["CUSTOMER", "PROVIDER"].includes(role)) {
    throw new AppError("You are not allowed to access conversations", 403);
  }
  if (!requestId) {
    throw new AppError("Repair request ID is required", 400);
  }
  if (!isRepairRequestId(requestId)) {
    throw new AppError("Invalid repair request ID", 400);
  }

  const isCustomer = role === "CUSTOMER";
  if (isCustomer && (typeof providerId !== "string" || !providerId.trim())) {
    throw new AppError("Provider ID is required", 400);
  }
  if (!isCustomer && providerId != null && providerId !== userId) {
    throw new AppError("Providers can only open their own conversations", 403);
  }

  const targetProviderId = isCustomer ? providerId : userId;
  const where = { requestId_providerId: { requestId, providerId: targetProviderId } };

  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        const existing = await tx.conversation.findUnique({ where });
        if (existing) {
          const participantId = isCustomer ? existing.customerId : existing.providerId;
          if (participantId !== userId) throw new AppError("Repair request not found", 404);
          if (!isCustomer) await lockProviderAccess(tx, userId, tokenVersion, { expiresAt });
          return existing;
        }

        // ProviderSkill has a foreign key to ProviderProfile.
        const categoryIds = await eligibleCategoryIds(tx, targetProviderId);
        if (!categoryIds.length) throw new AppError("Repair request not found", 404);

        const request = await tx.repairRequest.findFirst({
          where: {
            id: requestId,
            ...(isCustomer && { customerId: userId }),
            ...providerRequestEligibility(categoryIds, new Date(), targetProviderId),
          },
          select: { customerId: true },
        });
        if (!request) throw new AppError("Repair request not found", 404);

        await tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${requestId} FOR SHARE`;
        const state = await lockProviderAccess(tx, targetProviderId, isCustomer ? undefined : tokenVersion, { expiresAt });
        if (state !== "ACTIVE") throw new AppError("Repair request not found", 404);
        return tx.conversation.upsert({
          where,
          create: { requestId, customerId: request.customerId, providerId: targetProviderId },
          update: {},
        });
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      // A competing insert may surface as a unique or serialization conflict.
      // Retry with a fresh snapshot and recheck access before returning the winner.
      const serializationFailure = error?.code === "P2010" &&
        (error.meta?.code === "40001" || error.meta?.driverAdapterError?.cause?.originalCode === "40001");
      if (attempt === 3 || (!serializationFailure && !["P2002", "P2034"].includes(error?.code))) throw error;
    }
  }
}

/**
 * List conversations belonging to the authenticated customer
 * or provider.
 */
export async function listMyConversations({ userId, role }) {
  if (!userId || !role) {
    throw new AppError("Authentication required", 401);
  }

  if (role === "CUSTOMER") {
    const conversations = await prisma.conversation.findMany({
      where: {
        customerId: userId,
      },
      orderBy: {
        updatedAt: "desc",
      },
      include: {
        request: {
          select: {
            id: true,
            ...requestServiceSelect,
            description: true,
            status: true,
          },
        },
        provider: {
          select: {
            userId: true,
            user: {
              select: {
                fullName: true,
                profilePhotoUrl: true,
              },
            },
          },
        },
        messages: {
          take: 1,
          orderBy: {
            sentAt: "desc",
          },
          select: {
            id: true,
            content: true,
            senderId: true,
            sentAt: true,
          },
        },
      },
    });
    return conversations.map(row => ({ ...row, request: withServiceDisplay(row.request) }));
  }

  if (role === "PROVIDER") {
    const conversations = await prisma.conversation.findMany({
      where: {
        providerId: userId,
      },
      orderBy: {
        updatedAt: "desc",
      },
      include: {
        request: {
          select: {
            id: true,
            ...requestServiceSelect,
            description: true,
            status: true,
          },
        },
        customer: {
          select: {
            id: true,
            fullName: true,
            profilePhotoUrl: true,
          },
        },
        messages: {
          take: 1,
          orderBy: {
            sentAt: "desc",
          },
          select: {
            id: true,
            content: true,
            senderId: true,
            sentAt: true,
          },
        },
      },
    });
    return conversations.map(row => ({ ...row, request: withServiceDisplay(row.request) }));
  }

  throw new AppError("You are not allowed to access conversations", 403);
}

/**
 * Verify that the authenticated user is a participant in a conversation.
 */
export async function getAccessibleConversation({
  conversationId,
  userId,
  role,
}, db = prisma) {
  if (!conversationId) {
    throw new AppError("Conversation ID is required", 400);
  }
  if (!isRepairRequestId(conversationId)) {
    throw new AppError("Invalid conversation ID", 400);
  }

  const conversation = await db.conversation.findUnique({
    where: {
      id: conversationId,
    },
    include: {
      request: {
        select: {
          id: true,
          status: true,
          biddingDeadline: true,
          job: {
            select: {
              ...(role === "PROVIDER" && { id: true }),
              providerId: true,
              customerId: true,
            },
          },
        },
      },
    },
  });

  if (!conversation) {
    throw new AppError("Conversation not found", 404);
  }

  const isCustomer =
    role === "CUSTOMER" && conversation.customerId === userId;

  const isProvider =
    role === "PROVIDER" && conversation.providerId === userId;

  if (!isCustomer && !isProvider) {
    throw new AppError("Conversation not found", 404);
  }

  if (isProvider && conversation.request.job) {
    const { id, ...participants } = conversation.request.job;
    conversation.request.job = participants;
    if (participants.providerId === userId && participants.customerId === conversation.customerId) {
      conversation.bookingId = id;
    }
  }
  return conversation;
}

/**
 * Check the lock and booking state of an already authorized conversation.
 * Return whether its participants are booked together.
 */
export function assertCanSendMessage(conversation) {
  if (conversation.status !== "OPEN") {
    throw new AppError("This conversation is locked", 403);
  }

  const { job, status, biddingDeadline } = conversation.request;
  if (!job) {
    if (status !== "OPEN" || (biddingDeadline && biddingDeadline <= new Date())) {
      throw new AppError("This request is closed for messaging.", 403);
    }
    return false;
  }

  if (conversation.customerId !== job.customerId || conversation.providerId !== job.providerId) {
    throw new AppError(
      "Only the customer and booked provider can send messages after a bid is accepted",
      403,
    );
  }
  return true;
}
