/**
 * Registers the complete TrustCar model set.
 *
 * The existing API models remain the compatibility layer used by current
 * controllers/services. The ERD-only models are registered alongside them so
 * new modules can import them without keeping a second database package.
 */

import ActivityLog from '../app/activity_logs/model.js';
import EmailLog from '../app/email_logs/model.js';
import Appointment from '../app/appointments/model.js';
import Car from '../app/cars/model.js';
import CarModel from '../app/cars/carModel.model.js';
import Customer from '../app/customers/model.js';
import Deposit from '../app/deposits/model.js';
import VnpayIpnLog from '../app/vnpay/ipnLog.model.js';
import InspectionRecord from '../app/inspection/model.js';
import Lead from '../app/leads/model.js';
import PriceHistory from '../app/inventory/priceHistory.model.js';
import Role from '../app/roles/model.js';
import SavedCar from '../app/wishlist/model.js';
import User from '../app/users/model.js';

import Brand from '../app/brands/model.js';
import ChatConversation from '../app/live_chat/model.js';
import ChatMessage from '../app/live_chat/message.model.js';
import ContentItem from '../app/content/model.js';
import Feedback from '../app/feedback/model.js';
import InteractionEvent from '../app/tracking/model.js';
import LeadActivity from '../app/leads/activity.model.js';
import LeadTask from '../app/leads/task.model.js';
import LeadVehicleInterest from '../app/leads/vehicleInterest.model.js';
import Permission from '../app/roles/permission.model.js';
import RecommendationBatch from '../app/recommendations/model.js';
import SaleRecord from '../app/sales/model.js';
import ShowroomService from '../app/showroom_services/model.js';
import SystemSetting from '../app/base_settings/model.js';
import ValuationRule from '../app/customer_cpo/model.js';
import VisitorSession from '../app/tracking/visitorSession.model.js';

export {
  ActivityLog,
  Appointment,
  Brand,
  Car,
  CarModel,
  ChatConversation,
  ChatMessage,
  ContentItem,
  Customer,
  Deposit,
  EmailLog,
  Feedback,
  InspectionRecord,
  InteractionEvent,
  Lead,
  LeadActivity,
  LeadTask,
  LeadVehicleInterest,
  Permission,
  PriceHistory,
  RecommendationBatch,
  Role,
  SaleRecord,
  SavedCar,
  ShowroomService,
  SystemSetting,
  User,
  ValuationRule,
  VisitorSession,
  VnpayIpnLog,
};
