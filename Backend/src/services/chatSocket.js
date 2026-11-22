import { canUseCustomerSocket, socketAuth } from "../middleware/socketAuth.js";
import { getAccessibleConversation } from "./conversationService.js";
import { sendMessage } from "./messageService.js";
import { AppError } from "../utils/apperror.js";

export function registerChatSocket(io) {
  io.use(socketAuth);

  io.on("connection", (socket) => {
    const user = socket.data.user;
    if (user.role === "CUSTOMER") {
      socket.use(async (_packet, next) => {
        if (await canUseCustomerSocket(socket)) return next();
        socket.disconnect(true);
      });
    }

    console.log(
      `Authenticated socket connected: ${socket.id}, user: ${user.id}, role: ${user.role}`
    );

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

        socket.join(`conversation:${conversationId}`);

        socket.emit("conversation:joined", { conversationId });
      } catch (error) {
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
        });

        const recipients = await io.in(room).fetchSockets();
        await Promise.all(recipients.map(async (recipient) => {
          if (await canUseCustomerSocket(recipient)) recipient.emit("message:new", message);
          else recipient.disconnect(true);
        }));
      } catch (error) {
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

    socket.on("disconnect", () => {
      console.log(`Socket disconnected: ${socket.id}`);
    });
  });
}
