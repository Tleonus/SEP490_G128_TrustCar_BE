/**
 * @file appConstants.js
 * @description Core application enumerations, state machines, and lookup tables
 * for the TrustCar platform. All "magic strings" must be imported from here –
 * no inline string literals for domain values anywhere in the codebase.
 *
 * Ref: FE-09, FE-12, FE-13, GBR-04 through GBR-11, GBR-12, GBR-17
 */

// ── Vehicle Lifecycle States ──────────────────────────────────────────────────
// Ref: GBR-05 (state machine), GBR-06 (sold lock), FE-09
export const CarStatus = Object.freeze({
  DRAFT:            'DRAFT',
  UNDER_INSPECTION: 'UNDER_INSPECTION',
  APPROVED_CPO:     'APPROVED_CPO',
  REJECTED:         'REJECTED',
  INCOMING:         'INCOMING',    // Intake initiated; not yet certified or publicly listed
  MAINTENANCE:      'MAINTENANCE', // Undergoing pre-sale conditioning (scheduling ONLY – LI-05)
  AVAILABLE:        'AVAILABLE',   // Passed inspection; listed on public catalog
  RESERVED:         'RESERVED',    // Hold placed by a customer; blocks new viewings
  SOLD:             'SOLD',        // Transaction completed; record becomes read-only (GBR-06)
  DELISTED:         'DELISTED',    // Manually removed; not sold (terminal state)
});

/**
 * Valid status transitions (State Machine).
 * Key = current status; Value = array of allowed next statuses.
 * A car reaches AVAILABLE only from APPROVED_CPO (passed the CPO inspection, BF-01) or back from
 * RESERVED when a deposit ends: INCOMING / MAINTENANCE must go through the inspection first, and a
 * car leaving MAINTENANCE returns to INCOMING to be inspected.
 * Ref: GBR-05
 */
export const CAR_STATUS_TRANSITIONS = Object.freeze({
  [CarStatus.DRAFT]:            [CarStatus.UNDER_INSPECTION, CarStatus.DELISTED],
  [CarStatus.UNDER_INSPECTION]: [CarStatus.APPROVED_CPO, CarStatus.REJECTED],
  [CarStatus.APPROVED_CPO]:     [CarStatus.AVAILABLE, CarStatus.DELISTED],
  [CarStatus.REJECTED]:         [CarStatus.UNDER_INSPECTION, CarStatus.DELISTED],
  [CarStatus.INCOMING]:         [CarStatus.MAINTENANCE, CarStatus.DELISTED, CarStatus.UNDER_INSPECTION],
  [CarStatus.MAINTENANCE]:      [CarStatus.INCOMING, CarStatus.DELISTED],
  [CarStatus.AVAILABLE]:        [CarStatus.RESERVED, CarStatus.DELISTED],
  [CarStatus.RESERVED]:         [CarStatus.AVAILABLE, CarStatus.SOLD],
  [CarStatus.SOLD]:             [], // Terminal – GBR-06
  [CarStatus.DELISTED]:         [], // Terminal – GBR-25
});

// ── Inspection Record Lifecycle ───────────────────────────────────────────────
// A draft is editable, a pending record awaits approval, and a submitted record carries the verdict.
export const InspectionStatus = Object.freeze({
  DRAFT:            'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  SUBMITTED:        'SUBMITTED',
});

/**
 * How an inspection record was produced.
 * STAFF: full digital checklist; ADMIN_QUICK: admin 5-boolean shortcut;
 * LEGACY: records created before the checklist existed (no `source` stored).
 */
export const InspectionSource = Object.freeze({
  STAFF:       'STAFF',
  ADMIN_QUICK: 'ADMIN_QUICK',
  LEGACY:      'LEGACY',
});

// ── CRM Lead / Sales Pipeline Stages ─────────────────────────────────────────
// Ref: GBR-17, GBR-18, FE-10
export const LeadStage = Object.freeze({
  NEW:         'NEW',
  CONTACTED:   'CONTACTED',
  QUALIFIED:   'QUALIFIED',
  NEGOTIATING: 'NEGOTIATING',
  WON:         'WON',
  LOST:        'LOST',
});

/** Forward-only allowed transitions for Lead stages. Ref: GBR-17 */
export const LEAD_STAGE_TRANSITIONS = Object.freeze({
  [LeadStage.NEW]:         [LeadStage.CONTACTED, LeadStage.LOST],
  [LeadStage.CONTACTED]:   [LeadStage.QUALIFIED, LeadStage.LOST],
  [LeadStage.QUALIFIED]:   [LeadStage.NEGOTIATING, LeadStage.LOST],
  [LeadStage.NEGOTIATING]: [LeadStage.WON, LeadStage.LOST],
  [LeadStage.WON]:         [], // Terminal
  [LeadStage.LOST]:        [], // Terminal
});

// ── Appointment Types & Statuses ──────────────────────────────────────────────
// Ref: FE-05, FE-06, FE-07, LI-05 (maintenance scheduling ONLY)
export const AppointmentType = Object.freeze({
  TEST_DRIVE:  'TEST_DRIVE',
  VIEWING:     'VIEWING',
  MAINTENANCE: 'MAINTENANCE', // Intake scheduling ONLY – NO garage execution (LI-05)
  SERVICE:     'SERVICE',     // KAN-96: showroom service appointment (wash, polish, …)
});

export const AppointmentStatus = Object.freeze({
  PENDING:   'PENDING',
  CONFIRMED: 'CONFIRMED',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  NO_SHOW:   'NO_SHOW',
});

// ── User Roles ────────────────────────────────────────────────────────────────
// Ref: FE-12, FE-13, GBR-02, GBR-03, KAN-93, KAN-94
export const Roles = Object.freeze({
  MANAGER:         'MANAGER',         // full access; was ADMIN before role-restructure
  SALES_STAFF:     'SALES_STAFF',
  CUSTOMER:        'CUSTOMER',        // self-registered website customer – no internal permissions
  INSPECTOR_STAFF: 'INSPECTOR_STAFF', // CPO vehicle inspector (KAN-94); was INSPECTOR
  DELIVERY_STAFF:  'DELIVERY_STAFF',  // vehicle handover; no business permission yet
});

/**
 * Role names used before role-restructure → their replacement. Only the data migration and the
 * startup guard may read this: a legacy name must never grant access.
 */
export const LEGACY_ROLE_MAP = Object.freeze({
  ADMIN:     Roles.MANAGER,
  INSPECTOR: Roles.INSPECTOR_STAFF,
});

// Internal (staff) roles – the only roles Admin can assign via user management.
export const StaffRoles = Object.freeze([
  Roles.MANAGER,
  Roles.SALES_STAFF,
  Roles.INSPECTOR_STAFF,
  Roles.DELIVERY_STAFF,
]);

// ── Granular Permissions ───────────────────────────────────────────────────────
// Ref: FE-13
export const Permissions = Object.freeze({
  // ── User / Account Management ──
  USER_CREATE:       'user:create',
  USER_READ:         'user:read',
  USER_UPDATE:       'user:update',
  USER_DEACTIVATE:   'user:deactivate',

  // ── Vehicle Inventory (Staff + Admin) ──
  CAR_CREATE:        'car:create',
  CAR_READ:          'car:read',
  CAR_UPDATE:        'car:update',
  CAR_STATUS_CHANGE: 'car:status_change',
  CAR_IMAGE_MANAGE:  'car:image_manage',

  // ── Customer & Lead (CRM) ──
  CUSTOMER_READ:     'customer:read',
  CUSTOMER_CREATE:   'customer:create',
  CUSTOMER_UPDATE:   'customer:update',
  LEAD_READ:         'lead:read',
  LEAD_CREATE:       'lead:create',
  LEAD_UPDATE:       'lead:update',

  // ── Appointments ──
  APPOINTMENT_READ:   'appointment:read',
  APPOINTMENT_CREATE: 'appointment:create',
  APPOINTMENT_UPDATE: 'appointment:update',

  // ── Reporting / Analytics ──
  REPORT_VIEW:       'report:view',
  REPORT_EXPORT:     'report:export',

  // ── Inspection (CPO checklist) — KAN-94 ──
  // KAN-94/role-separation: authoring an inspection record is INSPECTOR_STAFF-only.
  // MANAGER can do everything (and is the only role allowed to approve a CPO
  // certificate); SALES_STAFF is read-only on this domain.
  INSPECTION_READ:   'inspection:read',   // read records, certificates, current-CPO status
  INSPECTION_WRITE:  'inspection:write',  // create, edit, sign and quick inspect — INSPECTOR_STAFF only
  INSPECTION_SUBMIT: 'inspection:submit', // submit for CPO approval — INSPECTOR_STAFF only
  INSPECTION_ADMIN:  'inspection:admin',  // templates, approve/reject CPO — MANAGER only
  // Putting an APPROVED_CPO car on the floor (APPROVED_CPO → AVAILABLE) is a
  // commercial step guarded by CAR_STATUS_CHANGE, not by inspection:admin.

  // ── Customer CPO purchase proposals ──
  CUSTOMER_CPO_PURCHASE_PROPOSAL: 'customer-cpo:purchase-proposal',

  // ── Showroom Service (KAN-96) ──
  SERVICE_READ:      'service:read',
  SERVICE_WRITE:     'service:write',     // create/update/deactivate service packages
});

// ── Role → Permission Matrix ───────────────────────────────────────────────────
/**
 * Separation of duties between the internal roles:
 *
 *  INSPECTOR_STAFF — owns the CPO checklist: car:read + inspection:read/write/submit.
 *                Cannot touch inventory, CRM, appointments, deposits or marketing.
 *  SALES_STAFF — owns the commercial pipeline: inventory, customers, leads,
 *                appointments, deposits, showroom services. Read-only on
 *                inspections (needs to know a car's CPO status before selling)
 *                and may move APPROVED_CPO → AVAILABLE via car:status_change.
 *  MANAGER     — everything, plus inspection:admin (approve/reject a CPO) and
 *                user/settings management.
 *  DELIVERY_STAFF — own profile and password only, until the handover flow exists.
 *
 * A single person may hold several roles (KAN-93); the effective permission set
 * is the union, e.g. SALES_STAFF + INSPECTOR_STAFF is a salesperson who also performs
 * inspections.
 */
export const ROLE_PERMISSIONS = Object.freeze({
  [Roles.MANAGER]: Object.values(Permissions),

  [Roles.SALES_STAFF]: [
    Permissions.CAR_READ,
    Permissions.CAR_CREATE,
    Permissions.CAR_UPDATE,
    Permissions.CAR_STATUS_CHANGE, // incl. APPROVED_CPO → AVAILABLE (đưa xe lên sàn)
    Permissions.CAR_IMAGE_MANAGE,
    Permissions.CUSTOMER_READ,
    Permissions.CUSTOMER_CREATE,
    Permissions.CUSTOMER_UPDATE,
    Permissions.LEAD_READ,
    Permissions.LEAD_CREATE,
    Permissions.LEAD_UPDATE,
    Permissions.APPOINTMENT_READ,
    Permissions.APPOINTMENT_CREATE,
    Permissions.APPOINTMENT_UPDATE,
    Permissions.REPORT_VIEW,
    Permissions.INSPECTION_READ,   // read-only: CPO status, certificates — never writes
    Permissions.SERVICE_READ,      // KAN-96: read service packages while consulting
  ],

  [Roles.INSPECTOR_STAFF]: [       // KAN-94
    Permissions.CAR_READ,          // needs the vehicle spec sheet to fill the checklist
    Permissions.INSPECTION_READ,
    Permissions.INSPECTION_WRITE,
    Permissions.INSPECTION_SUBMIT,
  ],

  // Profile and password only (guarded by verifyToken, not by a permission).
  [Roles.DELIVERY_STAFF]: [],

  [Roles.CUSTOMER]: [],
});

// ── Vehicle Specification Enums ───────────────────────────────────────────────
export const FuelType = Object.freeze({
  GASOLINE:  'GASOLINE',
  DIESEL:    'DIESEL',
  HYBRID:    'HYBRID',
  ELECTRIC:  'ELECTRIC',
  LPG:       'LPG',
});

export const Transmission = Object.freeze({
  MANUAL:    'MANUAL',
  AUTOMATIC: 'AUTOMATIC',
  CVT:       'CVT',
  DCT:       'DCT',
});

export const DriveType = Object.freeze({
  FWD:    'FWD',
  RWD:    'RWD',
  AWD:    'AWD',
  FOUR_WD: '4WD',
});

export const BodyType = Object.freeze({
  SEDAN:       'SEDAN',
  SUV:         'SUV',
  HATCHBACK:   'HATCHBACK',
  PICKUP:      'PICKUP',
  VAN:         'VAN',
  COUPE:       'COUPE',
  CONVERTIBLE: 'CONVERTIBLE',
  WAGON:       'WAGON',
  MPV:         'MPV',
  MINIVAN:     'MINIVAN',
});

// ── Audit Event Types ─────────────────────────────────────────────────────────
// Ref: GBR-24
export const ActivityEventType = Object.freeze({
  // Auth
  USER_LOGIN:            'USER_LOGIN',
  USER_LOGOUT:           'USER_LOGOUT',
  LOGIN_FAILED:          'LOGIN_FAILED',
  ACCOUNT_LOCKED:        'ACCOUNT_LOCKED',
  PASSWORD_CHANGED:      'PASSWORD_CHANGED',
  PASSWORD_RESET:        'PASSWORD_RESET',
  CUSTOMER_REGISTERED:   'CUSTOMER_REGISTERED',
  GOOGLE_LINKED:         'GOOGLE_LINKED',
  PROFILE_COMPLETED:     'PROFILE_COMPLETED',
  PROFILE_UPDATED:       'PROFILE_UPDATED',
  SETTINGS_UPDATED:      'SETTINGS_UPDATED',

  // User Management
  USER_CREATED:          'USER_CREATED',
  USER_UPDATED:          'USER_UPDATED',
  USER_DEACTIVATED:      'USER_DEACTIVATED',
  USER_ACTIVATED:        'USER_ACTIVATED',
  // KAN-101: admin-driven account actions, audited separately from USER_UPDATED
  // so the "Nhật ký" explorer can filter them without scanning the free-text summary.
  USER_LOCKED:           'USER_LOCKED',
  USER_UNLOCKED:         'USER_UNLOCKED',
  USER_PASSWORD_RESET:   'USER_PASSWORD_RESET',
  USER_ROLE_CHANGED:     'USER_ROLE_CHANGED',

  // Vehicle
  CAR_CREATED:           'CAR_CREATED',
  CAR_UPDATED:           'CAR_UPDATED',
  CAR_STATUS_CHANGED:    'CAR_STATUS_CHANGED',
  CAR_PRICE_UPDATED:     'CAR_PRICE_UPDATED',
  CAR_IMAGE_ADDED:       'CAR_IMAGE_ADDED',
  CAR_IMAGE_REMOVED:     'CAR_IMAGE_REMOVED',
  CAR_PUBLISHED_FACEBOOK: 'CAR_PUBLISHED_FACEBOOK', // KAN-91: đăng bài lên Facebook Page

  // Customer & Lead
  CUSTOMER_CREATED:      'CUSTOMER_CREATED',
  CUSTOMER_UPDATED:      'CUSTOMER_UPDATED',
  LEAD_CREATED:          'LEAD_CREATED',
  LEAD_STAGE_CHANGED:    'LEAD_STAGE_CHANGED',
  LEAD_NOTE_ADDED:       'LEAD_NOTE_ADDED',

  // Appointments
  APPOINTMENT_CREATED:   'APPOINTMENT_CREATED',
  APPOINTMENT_CONFIRMED: 'APPOINTMENT_CONFIRMED',
  APPOINTMENT_CANCELLED: 'APPOINTMENT_CANCELLED',
  APPOINTMENT_COMPLETED: 'APPOINTMENT_COMPLETED',
  APPOINTMENT_NO_SHOW:   'APPOINTMENT_NO_SHOW',
  APPOINTMENT_RESCHEDULED: 'APPOINTMENT_RESCHEDULED',
  APPOINTMENT_REASSIGNED: 'APPOINTMENT_REASSIGNED',
  APPOINTMENT_NO_SHOW_CORRECTED: 'APPOINTMENT_NO_SHOW_CORRECTED',
  STAFF_ATTENDANCE_MARKED: 'STAFF_ATTENDANCE_MARKED',
  STAFF_ATTENDANCE_KEEPER_CHANGED: 'STAFF_ATTENDANCE_KEEPER_CHANGED',

  // Showroom Service (KAN-96)
  SERVICE_CREATED:        'SERVICE_CREATED',
  SERVICE_UPDATED:        'SERVICE_UPDATED',
  SERVICE_DEACTIVATED:    'SERVICE_DEACTIVATED',
  SERVICE_APPOINTMENT_CREATED:   'SERVICE_APPOINTMENT_CREATED',
  SERVICE_APPOINTMENT_CANCELLED: 'SERVICE_APPOINTMENT_CANCELLED',

  // Lead Scoring (KAN-97)
  LEAD_SCORE_UPDATED:     'LEAD_SCORE_UPDATED',
  INTERACTION_TRACKED:    'INTERACTION_TRACKED',

  // Inspection (CPO checklist)
  INSPECTION_DRAFT_CREATED: 'INSPECTION_DRAFT_CREATED',
  INSPECTION_SUBMITTED:     'INSPECTION_SUBMITTED',
  INSPECTION_REJECTED:      'INSPECTION_REJECTED',
  INSPECTION_TEMPLATE_PUBLISHED: 'INSPECTION_TEMPLATE_PUBLISHED',

  // Wishlist & Price Drop Alerts
  CAR_SAVED_WISHLIST:       'CAR_SAVED_WISHLIST',
  CAR_REMOVED_WISHLIST:     'CAR_REMOVED_WISHLIST',
  WISHLIST_SYNCED:          'WISHLIST_SYNCED',
  PRICE_ALERT_SENT:         'PRICE_ALERT_SENT',
});

// ── File Upload Constraints ───────────────────────────────────────────────────
// Ref: MSG32, MSG33
export const UPLOAD = Object.freeze({
  MAX_FILE_SIZE_BYTES:   5 * 1024 * 1024, // 5 MB
  ALLOWED_MIME_TYPES:    ['image/jpeg', 'image/png', 'image/webp'],
  MAX_IMAGES_PER_CAR:    20,
  ALLOWED_EXTENSIONS:    ['.jpg', '.jpeg', '.png', '.webp'],
});

// ── Pagination Defaults ───────────────────────────────────────────────────────
export const PAGINATION = Object.freeze({
  DEFAULT_PAGE:  1,
  DEFAULT_LIMIT: 20,
  MAX_LIMIT:     100,
});

// ── Appointment Scheduling Constraints ───────────────────────────────────────
// Ref: GBR-19
export const APPOINTMENT_CONSTRAINTS = Object.freeze({
  MIN_HOURS_AHEAD:     2,   // Must be at least 2 hours in the future
  MAX_DAYS_AHEAD:      60,  // Cannot schedule more than 60 days out
  CONFLICT_BUFFER_MIN: 30,  // ±30 minute buffer for conflict detection (GBR-20)
});

