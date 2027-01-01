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
async function unread(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const conversations = req.user.role === "PROVIDER" ? await prisma.$queryRaw`
      SELECT m."conversationId", count(*)::int AS count
      FROM "Conversation" c JOIN "Message" m ON m."conversationId" = c.id
      WHERE c."providerId" = ${req.user.id} AND m."senderId" = c."customerId" AND m."providerUnread"
      GROUP BY m."conversationId"` : await prisma.$queryRaw`
      SELECT m."conversationId", count(*)::int AS count
      FROM "Conversation" c JOIN "Message" m ON m."conversationId" = c.id
      WHERE c."customerId" = ${req.user.id} AND m."senderId" = c."providerId" AND m."customerUnread"
      GROUP BY m."conversationId"`;
    res.json({ conversations, unreadCount: conversations.reduce((total, row) => total + row.count, 0) });
  } catch {
    res.status(500).json({ message: "Unable to load unread messages." });
  }
}

async function acknowledge(req, res) {
  res.set("Cache-Control", "private, no-store");
  const ids = req.body?.messageIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
      ids.some(id => typeof id !== "string" || !id || id.length > 64)) {
    return res.status(400).json({ message: "Invalid message selection." });
  }
  try {
    const conversationId = req.params.conversationId;
    const provider = req.user.role === "PROVIDER";
    const owner = provider ? { providerId: req.user.id } : { customerId: req.user.id };
    const flag = provider ? "providerUnread" : "customerUnread";
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, ...owner }, select: { providerId: true, customerId: true },
    });
    if (!conversation) return res.status(404).json({ message: "Conversation unavailable." });
    const { count } = await prisma.message.updateMany({
      where: { conversationId, conversation: owner, senderId: provider ? conversation.customerId : conversation.providerId,
        [flag]: true, id: { in: ids } },
      data: { [flag]: false },
    });
    if (count) req.app.locals.notifyInbox?.(req.user.id);
    res.json({ count });
  } catch {
    res.status(500).json({ message: "Unable to mark messages as read." });
  }
}

router.get("/unread", requireRole("CUSTOMER"), unread);
router.post("/:conversationId/messages/read", requireRole("CUSTOMER"), acknowledge);
router.get("/provider/unread", requireRole("PROVIDER"), unread);
router.post("/provider/:conversationId/messages/read", requireRole("PROVIDER"), acknowledge);
router.get("/:conversationId", getConversationById);

export default router;