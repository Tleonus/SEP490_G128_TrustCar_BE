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
import CarModel from './CarModel.js';
import Customer from './Customer.js';
import Deposit from '../app/deposits/model.js';
import VnpayIpnLog from '../app/vnpay/model.js';
import InspectionRecord from '../app/inspections/model.js';
import Lead from '../app/leads/model.js';
import PriceHistory from './PriceHistory.js';
import Role from './Role.js';
import SavedCar from '../app/wishlist/model.js';
import User from '../app/users/model.js';

import Brand from './brand.model.js';
import ChatConversation from '../app/chat/model.js';
import ChatMessage from './chat-message.model.js';
import ContentItem from '../app/marketing_captions/model.js';
import Feedback from './feedback.model.js';
import InteractionEvent from '../app/tracking/model.js';
import LeadActivity from './lead-activity.model.js';
import LeadTask from './lead-task.model.js';
import LeadVehicleInterest from './lead-vehicle-interest.model.js';
import Permission from './permission.model.js';
import RecommendationBatch from './recommendation-batch.model.js';
import SaleRecord from './sale-record.model.js';
import ShowroomService from '../app/showroom_services/model.js';
import SystemSetting from '../app/base_settings/model.js';
import ValuationRule from './valuation-rule.model.js';
import VisitorSession from './visitor-session.model.js';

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
