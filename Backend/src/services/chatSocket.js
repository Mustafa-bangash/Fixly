import { canUseMarketplaceSocket, socketAuth } from "../middleware/socketAuth.js";
import { getAccessibleConversation } from "./conversationService.js";
import { sendMessage } from "./messageService.js";
import { AppError } from "../utils/apperror.js";

// Invalidate counts only. Private content stays in the authorized conversation room.
export async function notifyMessageInbox(io, recipientId) {
  try {
    const sockets = await io.of('/case-updates').in('case-user:' + recipientId).fetchSockets();
    for (const socket of sockets) {
      if (['CUSTOMER', 'PROVIDER'].includes(socket.data.user?.role) && socket.data.user.id === recipientId &&
          await canUseMarketplaceSocket(socket)) socket.emit('messages:changed', {});
    }
  } catch {
    // Delivery is best effort. The counter also reconciles through REST.
  }
}

export function registerChatSocket(io) {
  io.use(socketAuth);

  io.on("connection", (socket) => {
    const user = socket.data.user;
    if (["CUSTOMER", "PROVIDER"].includes(user.role)) {
      socket.use(async (_packet, next) => {
        if (await canUseMarketplaceSocket(socket)) return next();
        socket.disconnect(true);
      });
    }

    // Join a conversation only after checking participant permissions.
    socket.on("conversation:join", async (payload = {}) => {
      try {
        const { conversationId } = payload;

        if (
          typeof conversationId !== "string" ||
          !conversationId.trim()
        ) {
          throw new AppError("A valid conversation ID is required", 400);
        }

        await getAccessibleConversation({
          conversationId,
          userId: user.id,
          role: user.role,
        });

        if (!(await canUseMarketplaceSocket(socket))) return socket.disconnect(true);
        socket.join(`conversation:${conversationId}`);

        socket.emit("conversation:joined", { conversationId });
      } catch (error) {
        if (!(await canUseMarketplaceSocket(socket))) return socket.disconnect(true);
        socket.emit("chat:error", {
          event: "conversation:join",
          message:
            error instanceof AppError
              ? error.message
              : "Unable to join this conversation",
        });
      }
    });

    // Send a message and deliver it to sockets in that conversation.
    socket.on("message:send", async (payload = {}) => {
      try {
        const { conversationId, content } = payload;

        if (
          typeof conversationId !== "string" ||
          !conversationId.trim()
        ) {
          throw new AppError("A valid conversation ID is required", 400);
        }

        const room = `conversation:${conversationId}`;

        // Require the socket to join the conversation first.
        if (!socket.rooms.has(room)) {
          throw new AppError(
            "Join the conversation before sending a message",
            403
          );
        }

        const message = await sendMessage({
          conversationId,
          userId: user.id,
          role: user.role,
          content,
          notifyInbox: id => notifyMessageInbox(io, id),
          tokenVersion: socket.data.marketplaceSession?.tokenVersion,
          expiresAt: socket.data.marketplaceSession?.expiresAt,
        });

        const recipients = await io.in(room).fetchSockets();
        await Promise.all(recipients.map(async (recipient) => {
          if (await canUseMarketplaceSocket(recipient)) recipient.emit("message:new", message);
          else recipient.disconnect(true);
        }));
      } catch (error) {
        if (!(await canUseMarketplaceSocket(socket))) return socket.disconnect(true);
        const submissionId = payload?.submissionId;
        const confirmedRejection = error instanceof AppError &&
          Number.isSafeInteger(submissionId) && submissionId > 0;
        socket.emit("chat:error", {
          event: "message:send",
          ...(confirmedRejection && { submissionId }),
          message:
            error instanceof AppError
              ? error.message
              : "Unable to send the message",
        });
      }
    });

    // Leave a conversation when it is no longer open in the UI.
    socket.on("conversation:leave", (payload = {}) => {
      const conversationId = payload?.conversationId;

      if (typeof conversationId === "string" && conversationId.trim()) {
        socket.leave(`conversation:${conversationId}`);
      }
    });

  });
}
