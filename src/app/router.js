/**
 * @file router.js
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
 * 1. Create src/app/<feature>/ (controller, model, router, service, validator)
 * 2. Import its router here and mount under the appropriate path
 * 3. No other files need modification for route registration
 */

import { Router } from 'express';
import healthRoutes      from './health/router.js';
import authRoutes        from './auth/router.js';
import registrationRoutes from './registration/router.js';
import userRoutes        from './users/router.js';
import carRoutes         from './cars/router.js';
import publicCarRoutes   from './public_cars/router.js';
import inventoryRoutes   from './inventory/router.js';
import inspectionRoutes  from './inspections/router.js';
import customerCarRoutes from './car_compare/router.js';
import customerAppointmentRoutes from './customer_appointments/router.js';
import customerValuationRoutes from './customer_valuations/router.js';
import customerPurchaseRoutes from './customer_purchases/router.js';
import customerSellRequestRoutes from './customer_sell_requests/router.js';
import staffSellRequestRoutes from './staff_sell_requests/router.js';
import customerPurchaseRequestRoutes from './customer_purchase_requests/router.js';
import staffPurchaseRequestRoutes from './staff_purchase_requests/router.js';
import serviceAppointmentRoutes from './service_appointments/router.js';
import appointmentRoutes from './appointments/router.js';
import staffAttendanceRoutes from './staff_attendance/router.js';
import baseSettingsRoutes   from './base_settings/router.js';
import publicSettingsRoutes from './public_settings/router.js';
import wishlistRoutes       from './wishlist/router.js';
import publicWishlistRoutes from './public_wishlist/router.js';
import leadPublicRoutes     from './public_leads/router.js';
import leadRoutes           from './leads/router.js';
import emailLogRoutes       from './email_logs/router.js';
import activityLogRoutes    from './activity_logs/router.js';
import auditLogRoutes       from './audit_logs/router.js';
import marketingCaptionRoutes from './marketing_captions/router.js';
import facebookPublishRoutes from './facebook_publish/router.js';
import loanSettingsRoutes   from './loan_settings/router.js';
import publicChatRoutes     from './chat/router.js';
import liveChatPublicRoutes from './live_chat/router.js';
import manageChatRoutes     from './manage_chat/router.js';
import profileRoutes        from './profile/router.js';
import depositRoutes        from './deposits/router.js';
import vnpayRoutes          from './vnpay/router.js';
import { publicRouter as publicServiceRoutes, manageRouter as manageServiceRoutes } from './showroom_services/router.js';
import { publicRouter as publicBlogRoutes, manageRouter as manageBlogRoutes } from './blog/router.js';
import trackRoutes          from './tracking/router.js';
import vehicleHistoryRoutes from './vehicle_history/router.js';
import analyticsRoutes      from './analytics/router.js';  // KAN-100

const router = Router();

// ── Health Probes ──────────────────────────────────────────────────────────
router.use(healthRoutes);

// ── Auth ──────────────────────────────────────────────────────────────────
router.use('/auth', authRoutes);
router.use('/auth', registrationRoutes);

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
router.use('/customer/sell-requests', customerSellRequestRoutes);
router.use('/staff/sell-requests', staffSellRequestRoutes);
router.use('/customer/purchase-requests', customerPurchaseRequestRoutes);
router.use('/staff/purchase-requests', staffPurchaseRequestRoutes);
router.use('/customer/wishlist', wishlistRoutes);
router.use('/admin', baseSettingsRoutes);
router.use('/admin', emailLogRoutes);
router.use('/admin', activityLogRoutes);

// ── Test-Drive Booking (Customer, Staff & Admin) ───────────────────────────

// ── Lead Pipeline ─────────────────────────────────────────────────────────// Public intake first: it only owns POST /, so it must not shadow the
// authenticated router's GET /:id. See leadPublicRoutes.js.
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
router.use('/marketing', marketingCaptionRoutes);
router.use('/marketing', facebookPublishRoutes);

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
router.use('/deposits', vnpayRoutes); // before depositRoutes: static /vnpay-* paths vs /:id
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
