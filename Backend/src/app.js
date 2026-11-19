import express from "express";
import http from "http";
import cors from "cors";
import cookieParser from "cookie-parser";
import { Server } from "socket.io";
import uploadRoutes from "./routes/uploadRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import profileRoutes from "./routes/profileRoutes.js";
import { registerChatSocket } from "./services/chatSocket.js";
import conversationRoutes from "./routes/conversationRoutes.js";
import technicianRoutes from "./routes/technicianRoutes.js";
import repairRequestRoutes from "./routes/repairRequestRoutes.js";
import providerRequestRoutes from "./routes/providerRequestRoutes.js";
import { runDraftCleanup } from "./services/draftCleanupService.js";

const app = express();

app.use(cors({
  origin: process.env.CLIENT_URL,
  credentials: true,
  exposedHeaders: ["Retry-After"],
}));
app.use(express.json());
app.use(cookieParser());

app.use("/api/upload", uploadRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/technician", technicianRoutes);
app.use("/api/conversations", conversationRoutes);
app.use("/api/repair-requests", repairRequestRoutes);
app.use("/api/provider", providerRequestRoutes);


const PORT = process.env.PORT || 5000;

const server = http.createServer(app);


const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_URL || "http://localhost:5173",
    credentials: true,
  },
});
registerChatSocket(io);

let cleanupRunning = false;

async function runScheduledDraftCleanup() {
  if (cleanupRunning) {
    return;
  }

  cleanupRunning = true;

  try {
    const result = await runDraftCleanup();

    if (result.expiredCount > 0 || result.processedCount > 0) {
      console.log("Draft cleanup completed", result);
    }
  } catch (error) {
      console.error("Draft cleanup cycle failed", {
      name: error?.name,
      code: error?.code,
      message: String(error?.message || "Unknown error")
        .replace(/postgres(?:ql)?:\/\/\S+/gi, "[REDACTED]")
        .replace(/https?:\/\/\S+/gi, "[REDACTED]")
        .slice(0, 500),
    });
  } finally {
    cleanupRunning = false;
  }
}

// Run once at startup, then every five minutes.
void runScheduledDraftCleanup();

setInterval(() => {
  void runScheduledDraftCleanup();
}, 5 * 60 * 1000);

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
