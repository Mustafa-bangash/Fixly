import { startEmergencyNotificationDelivery } from './services/emergencyNotificationService.js';
import { startMaintenanceEmailScheduler } from './services/maintenanceEmailService.js';
import { registerCaseNotificationSocket, registerEmergencyNotificationPublisher } from './services/caseNotificationSocket.js';
import { startMaintenanceReminderScheduler } from './services/maintenanceReminderEngine.js';
import { startCaseNotificationDelivery } from './services/caseNotificationService.js';
import { cleanComplaintEvidence } from './services/complaintService.js';
import { cleanWarrantyDisputeEvidence } from './services/warrantyDisputeService.js';
import { cleanWarrantyEvidence } from './services/warrantyRepairService.js';
import { cleanWarrantyLocations } from './services/warrantyRepairLocationService.js';
import { cleanReviewUploads } from "./services/reviewService.js";
import http from "http";
import { Server } from "socket.io";
import { createApp } from "./createApp.js";
import { startCustomerModerationNotifications } from "./admin/customers/notifications.js";
import { startProviderModerationNotifications } from "./admin/providers/notifications.js";
import { initializeAdmin } from "./admin/index.js";
import { notifyCustomerInbox, registerChatSocket } from "./services/chatSocket.js";
import { registerLiveLocationSocket } from "./services/liveLocationSocket.js";
import { cleanBookingLocations } from "./services/liveLocationService.js";
import { pruneBookingRoutes } from "./services/bookingRouting.js";
import { cleanRepairEvidence } from "./services/repairEvidenceService.js";
import { runDraftCleanup } from "./services/draftCleanupService.js";

const admin = await initializeAdmin();
const app = createApp({ admin });

const PORT = process.env.PORT || 5000;

const server = http.createServer(app);


const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_URL || "http://localhost:5173",
    credentials: true,
  },
});
registerChatSocket(io);
app.locals.notifyInbox = id => notifyCustomerInbox(io, id);
startCaseNotificationDelivery(registerCaseNotificationSocket(io));
startEmergencyNotificationDelivery(registerEmergencyNotificationPublisher(io));
startMaintenanceReminderScheduler();
startMaintenanceEmailScheduler();
Object.assign(app.locals, registerLiveLocationSocket(io));
function cleanTracking() {
  pruneBookingRoutes();
  void cleanWarrantyLocations().catch(() => console.error("Warranty location cleanup failed"));
  void cleanBookingLocations().catch(() => console.error("Booking location cleanup failed"));
}
cleanTracking();
setInterval(cleanTracking, 30_000).unref();
startCustomerModerationNotifications();
startProviderModerationNotifications(admin?.noticeDb);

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
function runScheduledCleanup() {
  void runScheduledDraftCleanup();
  void cleanReviewUploads().catch(() => console.error("Review photo cleanup cycle failed"));
  void cleanComplaintEvidence().catch(() => console.error("Complaint evidence cleanup failed"));
  void cleanWarrantyDisputeEvidence().catch(() => console.error("Warranty dispute evidence cleanup failed"));
  void cleanWarrantyEvidence().catch(() => console.error("Warranty evidence cleanup cycle failed"));
  void cleanRepairEvidence().catch(() => console.error("Repair evidence cleanup cycle failed"));
}
runScheduledCleanup();
setInterval(runScheduledCleanup, 5 * 60 * 1000).unref();

server.listen(PORT, process.env.FIXLY_BIND_HOST, () => {
  console.log(`Server running on port ${PORT}`);
});
