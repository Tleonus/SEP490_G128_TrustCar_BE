/**
 * @file index.js
 * @description Master API Router – mounts all sub-routers under /api/v1.
 *
 * Route structure:
 *   /api/v1/health          → Health & readiness probes
 *   /api/v1/auth            → Authentication (login, logout, profile, password)
 *   /api/v1/users           → Staff account management (Admin only)
 *   /api/v1/manage/cars     → Vehicle inventory CRUD (Staff & Admin)
 *   /api/v1/public/cars     → Public vehicle catalog (unauthenticated)
 *   /api/v1/customer/appointments → Customer test-drive booking (CUSTOMER)
 *   /api/v1/appointments    → Test-drive appointment handling (Staff & Admin)
 *   /api/v1/profile         → Own profile and settings (any signed-in account; settings: CUSTOMER)
 *
 * Adding new feature routes:
 * 1. Create src/app/<feature>/router.js
 * 2. Import it here and mount under the appropriate path
 * 3. No other files need modification for route registration
 */

import { Router } from 'express';
import healthRoutes      from '../app/health/router.js';
import authRoutes        from '../app/auth/router.js';
import userRoutes        from '../app/users/router.js';
import carRoutes         from '../app/cars/router.js';
import publicCarRoutes   from '../app/public_cars/router.js';
import inventoryRoutes   from '../app/inventory/router.js';
import inspectionRoutes  from '../app/inspection/router.js';
import customerCarRoutes from '../app/car_compare/router.js';
import customerAppointmentRoutes from '../app/appointments/customer.router.js';
import customerValuationRoutes from '../app/customer_cpo/router.js';
import customerPurchaseRoutes from '../app/customer_cpo/purchase.router.js';
import serviceAppointmentRoutes from '../app/service_appointment/router.js';
import appointmentRoutes from '../app/appointments/router.js';
import staffAttendanceRoutes from '../app/staff_attendance/router.js';
import baseSettingsRoutes   from '../app/base_settings/router.js';
import publicSettingsRoutes from '../app/base_settings/public.router.js';
import wishlistRoutes       from '../app/wishlist/router.js';
import publicWishlistRoutes from '../app/wishlist/public.router.js';
import leadPublicRoutes     from '../app/leads/public.router.js';
import leadRoutes           from '../app/leads/router.js';
import emailLogRoutes       from '../app/email_logs/router.js';
import activityLogRoutes    from '../app/activity_logs/router.js';
import auditLogRoutes       from '../app/activity_logs/audit.router.js';
import marketingRoutes      from '../app/marketing/router.js';
import loanSettingsRoutes   from '../app/loan_settings/router.js';
import publicChatRoutes     from '../app/chat/router.js';
import liveChatPublicRoutes from '../app/live_chat/router.js';
import manageChatRoutes     from '../app/live_chat/manage.router.js';
import profileRoutes        from '../app/profile/router.js';
import depositRoutes        from '../app/deposits/router.js';
import { publicRouter as publicServiceRoutes, manageRouter as manageServiceRoutes } from '../app/showroom_services/router.js';
import { publicRouter as publicBlogRoutes, manageRouter as manageBlogRoutes } from '../app/blog/router.js';
import trackRoutes          from '../app/tracking/router.js';
import vehicleHistoryRoutes from '../app/vehicle_history/router.js';
import analyticsRoutes      from '../app/analytics/router.js';  // KAN-100

const router = Router();

// ── Health Probes ──────────────────────────────────────────────────────────
router.use('/health', healthRoutes);

// ── Auth ──────────────────────────────────────────────────────────────────
router.use('/auth', authRoutes);

// ── Internal Staff Management (Admin only) ─────────────────────────────────
router.use('/users', userRoutes);

// ── Protected Inventory Management (Staff & Admin) ─────────────────────────
router.use('/manage/cars', carRoutes);

// ── Audit Log Explorer (Admin only, read-only) – KAN-92 ─────────────────────
router.use('/manage/audit-logs', auditLogRoutes);

// ── Public Catalog (No Auth) ───────────────────────────────────────────────
router.use('/public/cars', publicCarRoutes);
router.use('/public/wishlist', publicWishlistRoutes);
router.use('/public/chat', publicChatRoutes);
router.use('/public/live-chat', liveChatPublicRoutes);
router.use('/manage/chat', manageChatRoutes);
router.use('/public', publicSettingsRoutes);
router.use('/public', vehicleHistoryRoutes); // KAN-98: /public/history/:code/pdf + /public/verify/:hash
router.use('/settings', loanSettingsRoutes);

// ── Inventory Aging & Markdown (Staff & Admin) ───────────────────────────
router.use('/inventory', inventoryRoutes);

// ── Car Inspection Workflow & Approval Engine (Inspector & Admin) ─────────
router.use('/inspections', inspectionRoutes);

// ── Customer-only Vehicle Comparison (CUSTOMER role) ───────────────────────
router.use('/customer/cars', customerCarRoutes);
router.use('/customer/vehicle-assessments', customerValuationRoutes);
router.use('/staff/customer-cpo', customerPurchaseRoutes);
router.use('/customer/wishlist', wishlistRoutes);
router.use('/admin', baseSettingsRoutes);
router.use('/admin', emailLogRoutes);
router.use('/admin', activityLogRoutes);

// ── Test-Drive Booking (Customer, Staff & Admin) ───────────────────────────

// ── Lead Pipeline ─────────────────────────────────────────────────────────// Public intake first: it only owns POST /, so it must not shadow the
// authenticated router's GET /:id. See ../app/leads/public.router.js.
router.use('/leads', leadPublicRoutes);
router.use('/leads', leadRoutes);
// KAN-97: alias để FE /admin/sales (gọi /manage/leads) hết rơi về demo fallback.
router.use('/manage/leads', leadRoutes);

// KAN-100 — Admin analytics dashboard
router.use('/manage/analytics', analyticsRoutes);

// Alias: FE /admin/sales (salesCrmApi.js) gọi /manage/appointments?status=COMPLETED.
// Mount cùng router với /appointments (verifyToken + requirePermission APPOINTMENT_READ)
// để Promise.all([listLeads, listCompletedAppointments]) không reject và pipeline Sale
// hết rơi về demoCrmStore. Cùng pattern đã dùng cho /manage/leads ở KAN-97.
router.use('/manage/appointments', appointmentRoutes);

// ── Marketing Tooling (Admin & Sales staff) ────────────────────────────────
router.use('/marketing', marketingRoutes);

// ── Test-drive Booking: customer side (CUSTOMER) and staff side (Staff & Admin) ──
// KAN-96 service routes mount first so "/service" is not swallowed by the
// test-drive router's "/:id" catch-all.
router.use('/customer/appointments/service', serviceAppointmentRoutes);
router.use('/customer/appointments', customerAppointmentRoutes);
router.use('/appointments', appointmentRoutes);
router.use('/staff-attendance', staffAttendanceRoutes); // who is at work → test-drive staffing

// ── Own profile & settings (signed-in account) ─────────────────────────────
router.use('/profile', profileRoutes);

// ── Deposit & Online Hold (KAN-22) + VNPay payment (KAN-99) ────────────────
router.use('/deposits', depositRoutes);

// ── Showroom Services (KAN-96) ─────────────────────────────────────────────
router.use('/public/services', publicServiceRoutes);
router.use('/manage/services', manageServiceRoutes);

// ── Blog / Tin tức & External Used-Car News Sync ───────────────────────────
router.use('/public/blog', publicBlogRoutes);
router.use('/manage/blog', manageBlogRoutes);

// ── Interaction Tracking (KAN-97) ──────────────────────────────────────────
router.use('/track', trackRoutes);

export default router;
