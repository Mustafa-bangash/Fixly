import customerAlertRoutes from './routes/customerAlertRoutes.js';
import emergencyNotificationRoutes from './routes/emergencyNotificationRoutes.js';
import maintenanceEmailRoutes from './routes/maintenanceEmailRoutes.js';
import caseNotificationRoutes from './routes/caseNotificationRoutes.js';
import maintenanceReminderRoutes from './routes/maintenanceReminderRoutes.js';
import { readProviderScore } from './controllers/providerScoreController.js';
import caseDashboardRoutes from './routes/caseDashboardRoutes.js';
import complaintRoutes from './routes/complaintRoutes.js';
import { createWarrantyLocationRouter } from './routes/warrantyLocationRoutes.js';
import { createWarrantyRouter } from "./routes/warrantyRoutes.js";
import { readProviderReviews } from "./controllers/reviewController.js";
import { requireAuth, requireRole } from "./middleware/authMiddleware.js";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { createAdminApp } from "./admin/app.js";
import uploadRoutes from "./routes/uploadRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import profileRoutes from "./routes/profileRoutes.js";
import conversationRoutes from "./routes/conversationRoutes.js";
import technicianRoutes from "./routes/technicianRoutes.js";
import repairRequestRoutes from "./routes/repairRequestRoutes.js";
import { createBookingRouter } from "./routes/bookingRoutes.js";
import providerRequestRoutes from "./routes/providerRequestRoutes.js";

export function createApp({ clientOrigin = process.env.CLIENT_URL, admin } = {}) {
  const app = express();
  app.use(cookieParser());
  app.use("/api/admin", createAdminApp(admin));

  app.use(cors({
    origin: clientOrigin,
    credentials: true,
    exposedHeaders: ["Retry-After"],
  }));
  app.use(express.json());

  app.use("/api/maintenance-email", maintenanceEmailRoutes);
  app.use("/api/emergency-notifications", emergencyNotificationRoutes);
  app.use("/api/customer/alerts", customerAlertRoutes);
  app.use("/api/case-notifications", caseNotificationRoutes);
  app.use('/api/customer/maintenance-reminders', maintenanceReminderRoutes);
  app.use("/api/cases", caseDashboardRoutes);
  app.use("/api/complaints", complaintRoutes);
  app.use("/api/upload", uploadRoutes);
  app.use("/api/auth", authRoutes);
  app.use("/api/profile", profileRoutes);
  app.use("/api/technician", technicianRoutes);
  app.use("/api/conversations", conversationRoutes);
  app.use("/api/repair-requests", repairRequestRoutes);
  app.use("/api/customer/warranty-tracking", createWarrantyLocationRouter("CUSTOMER"));
  app.use("/api/provider/warranty-tracking", createWarrantyLocationRouter("PROVIDER"));
  app.use("/api/customer/warranties", createWarrantyRouter("CUSTOMER"));
  app.use("/api/provider/warranty-claims", createWarrantyRouter("PROVIDER"));
  app.use("/api/customer/bookings", createBookingRouter("CUSTOMER"));
  app.get("/api/providers/:providerId/reviews", requireAuth, requireRole("CUSTOMER"), readProviderReviews);
  app.get("/api/provider/reviews", requireAuth, requireRole("PROVIDER"), readProviderReviews);
  app.get("/api/providers/:providerId/score", requireAuth, requireRole("CUSTOMER"), readProviderScore);
  app.get("/api/provider/score", requireAuth, requireRole("PROVIDER"), readProviderScore);
  app.use("/api/provider", providerRequestRoutes);
  return app;
}
