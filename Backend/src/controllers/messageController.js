import {
  sendMessage,
  getConversationMessages,
} from "../services/messageService.js";
import { AppError } from "../utils/apperror.js";

function handleError(res, error) {
  const databaseMessage = error?.meta?.driverAdapterError?.cause?.originalMessage ?? error?.message;
  if (typeof databaseMessage === "string" && databaseMessage.includes("FIXLY_CUSTOMER_SESSION_BLOCKED")) {
    return res.status(401).json({ message: "Invalid authentication token" });
  }
  if (error instanceof AppError) {
    return res.status(error.status).json({
      message: error.message,
    });
  }

  console.error("Unexpected message controller error");

  return res.status(500).json({
    message: "Something went wrong. Please try again.",
  });
}

/**
 * POST /api/conversations/:conversationId/messages
 * Send a message in a conversation.
 */
export async function createMessage(req, res) {
  try {
    const message = await sendMessage({
      conversationId: req.params.conversationId,
      userId: req.user.id,
      role: req.user.role,
      content: req.body?.content,
      notifyInbox: req.app.locals.notifyInbox,
      tokenVersion: req.authSession?.tokenVersion,
      expiresAt: req.authSession?.expiresAt,
    });

    return res.status(201).json({
      message: "Message sent successfully",
      data: message,
    });
  } catch (error) {
    return handleError(res, error);
  }
}

/**
 * GET /api/conversations/:conversationId/messages
 * Retrieve message history.
 */
export async function getMessages(req, res) {
  try {
    const messages = await getConversationMessages({
      conversationId: req.params.conversationId,
      userId: req.user.id,
      role: req.user.role,
      limit: req.query.limit,
      before: req.query.before,
    });

    return res.set("Cache-Control", "private, no-store").status(200).json({
      messages,
    });
  } catch (error) {
    return handleError(res, error);
  }
}
