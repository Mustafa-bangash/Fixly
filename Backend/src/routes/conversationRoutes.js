import { Router } from "express";
import messageRoutes from "./messageRoutes.js";
import {
  openConversation,
  getMyConversations,
  getConversationById,
} from "../controllers/conversationController.js";
import { prisma } from "../config/prisma.js";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";

const router = Router();

router.use(requireAuth);

router.get("/", getMyConversations);
router.post("/", openConversation);
router.use("/:conversationId/messages", messageRoutes);
router.get("/unread", requireRole("CUSTOMER"), async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const conversations = await prisma.$queryRaw`
      SELECT m."conversationId", count(*)::int AS count
      FROM "Conversation" c JOIN "Message" m ON m."conversationId" = c.id
      WHERE c."customerId" = ${req.user.id} AND m."senderId" = c."providerId" AND m."customerUnread"
      GROUP BY m."conversationId"`;
    res.json({ conversations, unreadCount: conversations.reduce((total, row) => total + row.count, 0) });
  } catch {
    res.status(500).json({ message: "Unable to load unread messages." });
  }
});

router.post("/:conversationId/messages/read", requireRole("CUSTOMER"), async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const ids = req.body?.messageIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
      ids.some(id => typeof id !== "string" || !id || id.length > 64)) {
    return res.status(400).json({ message: "Invalid message selection." });
  }
  try {
    const conversationId = req.params.conversationId;
    const customerId = req.user.id;
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, customerId }, select: { providerId: true },
    });
    if (!conversation) return res.status(404).json({ message: "Conversation unavailable." });
    const { count } = await prisma.message.updateMany({
      where: { conversationId, conversation: { customerId }, senderId: conversation.providerId,
        customerUnread: true, id: { in: ids } },
      data: { customerUnread: false },
    });
    if (count) req.app.locals.notifyInbox?.(customerId);
    res.json({ count });
  } catch {
    res.status(500).json({ message: "Unable to mark messages as read." });
  }
});

router.get("/:conversationId", getConversationById);

export default router;