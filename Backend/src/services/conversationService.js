import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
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
          return existing;
        }

        // ProviderSkill has a foreign key to ProviderProfile.
        const categoryIds = await eligibleCategoryIds(tx, targetProviderId);
        if (!categoryIds.length) throw new AppError("Repair request not found", 404);

        const request = await tx.repairRequest.findFirst({
          where: {
            id: requestId,
            ...(isCustomer && { customerId: userId }),
            ...providerRequestEligibility(categoryIds),
          },
          select: { customerId: true },
        });
        if (!request) throw new AppError("Repair request not found", 404);

        return tx.conversation.upsert({
          where,
          create: { requestId, customerId: request.customerId, providerId: targetProviderId },
          update: {},
        });
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      // A competing insert may surface as a unique or serialization conflict.
      // Retry with a fresh snapshot and recheck access before returning the winner.
      if (attempt === 3 || !["P2002", "P2034"].includes(error?.code)) throw error;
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
    return prisma.conversation.findMany({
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
  }

  if (role === "PROVIDER") {
    return prisma.conversation.findMany({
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
}) {
  if (!conversationId) {
    throw new AppError("Conversation ID is required", 400);
  }

  const conversation = await prisma.conversation.findUnique({
    where: {
      id: conversationId,
    },
    include: {
      request: {
        select: {
          id: true,
          status: true,
          job: {
            select: {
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
    throw new AppError(
      "You do not have access to this conversation",
      403,
    );
  }

  return conversation;
}

/**
 * Determine whether a participant can send a new message.
 * A locked conversation is read-only.
 */
export async function assertCanSendMessage({
  conversation,
  userId,
  role,
}) {
  if (conversation.status !== "OPEN") {
    throw new AppError("This conversation is locked", 403);
  }

  const isCustomer =
    role === "CUSTOMER" && conversation.customerId === userId;

  const isProvider =
    role === "PROVIDER" && conversation.providerId === userId;

  if (!isCustomer && !isProvider) {
    throw new AppError(
      "You do not have permission to send messages here",
      403,
    );
  }

  const job = await prisma.job.findUnique({
    where: {
      requestId: conversation.requestId,
    },
    select: {
      customerId: true,
      providerId: true,
    },
  });

    if (job) {
        const isBookedConversation =
            conversation.customerId === job.customerId &&
            conversation.providerId === job.providerId;

        const isBookedCustomer =
            role === "CUSTOMER" &&
            userId === job.customerId &&
            isBookedConversation;

        const isBookedProvider =
            role === "PROVIDER" &&
            userId === job.providerId &&
            isBookedConversation;

        if (!isBookedCustomer && !isBookedProvider) {
            throw new AppError(
            "Only the customer and booked provider can send messages after a bid is accepted",
            403,
            );
        }
    }



  return true;
}