const { z } = require('zod');

const uuid = z.string().uuid();
const phone = z.string().trim().regex(/^\+?[0-9 ()-]{8,18}$/);
const bloodGroup = z.enum(['A+','A-','B+','B-','AB+','AB-','O+','O-']);
const componentType = z.enum(['WHOLE_BLOOD','PRBC','PLATELETS','FFP','OTHER']);
const inventoryStatus = z.enum(['AVAILABLE','LOW_STOCK','QUARANTINED']);
const verificationStatus = z.enum(['VERIFIED','REJECTED','SUSPENDED']);

const bloodRequestSchema = z.object({
  requestReferenceName: z.string().trim().min(2).max(100),
  bloodGroup,
  componentType,
  unitsRequired: z.number().int().min(1).max(20),
  hospitalName: z.string().trim().min(2).max(160),
  hospitalLocation: z.string().trim().min(4).max(300),
  requiredAt: z.string().datetime(),
  contactPhone: phone,
  alternatePhone: phone.or(z.literal('')).optional(),
  urgency: z.enum(['CRITICAL','URGENT','NORMAL']),
  additionalInformation: z.string().trim().max(1000).optional(),
  accuracyConfirmed: z.literal(true),
}).strict();

const ambulanceRequestSchema = z.object({
  requesterName: z.string().trim().min(2).max(100),
  contactPhone: phone,
  pickupLocation: z.string().trim().min(5).max(300),
  pickupLatitude: z.number().min(-90).max(90).nullable().optional(),
  pickupLongitude: z.number().min(-180).max(180).nullable().optional(),
  locationConsent: z.boolean().default(false),
  destinationHospital: z.string().trim().max(160).optional(),
  emergencyType: z.enum(['MEDICAL_EMERGENCY','ACCIDENT','PATIENT_TRANSFER','HOSPITAL_TRANSFER','OTHER']),
  requestedCategory: z.enum(['ANY','BLS','ALS','PATIENT_TRANSPORT','OTHER']).default('ANY'),
  numberOfPatients: z.number().int().min(1).max(10).default(1),
  additionalInstructions: z.string().trim().max(1000).optional(),
}).strict().refine((value) => {
  const hasLatitude = value.pickupLatitude !== undefined && value.pickupLatitude !== null;
  const hasLongitude = value.pickupLongitude !== undefined && value.pickupLongitude !== null;
  return hasLatitude === hasLongitude && (!hasLatitude || value.locationConsent);
}, { message: 'Share coordinates only when both values are present and location consent is given' });

const partnerSchema = z.object({
  name: z.string().trim().min(2).max(160),
  partnerType: z.enum(['BLOOD_BANK','HOSPITAL','CLINIC']),
  authorizedUserId: uuid.nullable().optional(),
  contactName: z.string().trim().max(100).optional(),
  contactPhone: phone,
  address: z.string().trim().min(5).max(300),
  serviceArea: z.string().trim().min(2).max(120),
  adminNotes: z.string().trim().max(1000).optional(),
}).strict();

const providerSchema = z.object({
  name: z.string().trim().min(2).max(160),
  authorizedUserId: uuid.nullable().optional(),
  contactPhone: phone,
  serviceArea: z.string().trim().min(2).max(120),
  adminNotes: z.string().trim().max(1000).optional(),
}).strict();

const inventorySchema = z.object({
  partnerId: uuid,
  bloodGroup,
  componentType,
  componentLabel: z.string().trim().max(100).optional(),
  availableUnits: z.number().int().min(0).max(10000),
  expiryDate: z.string().date(),
  collectedAt: z.string().datetime().nullable().optional(),
  storageFacility: z.string().trim().min(2).max(200),
  status: inventoryStatus,
  note: z.string().trim().max(500).optional(),
}).strict();

const bloodStatusSchema = z.object({
  status: z.enum(['UNDER_REVIEW','AVAILABILITY_CONFIRMED','READY_FOR_COLLECTION','FULFILLED','REJECTED','CANCELLED','EXPIRED']),
  reason: z.string().trim().max(1000).optional(),
}).strict();

const ambulanceStatusSchema = z.object({
  status: z.enum(['DISPATCH_PENDING','ACCEPTED','EN_ROUTE','ARRIVED','PATIENT_PICKED_UP','COMPLETED','CANCELLED','REJECTED']),
  reason: z.string().trim().max(1000).optional(),
  estimatedArrivalAt: z.string().datetime().nullable().optional(),
}).strict().refine((value) => !value.estimatedArrivalAt ||
  (['ACCEPTED','EN_ROUTE'].includes(value.status) && new Date(value.estimatedArrivalAt).getTime() > Date.now()),
{ message: 'Estimated arrival must be a future time reported during provider acceptance or dispatch' });

const assignmentSchema = z.object({
  providerId: uuid,
  vehicleId: uuid,
}).strict();

const vehicleSchema = z.object({
  category: z.enum(['BLS','ALS','PATIENT_TRANSPORT','OTHER']),
  categoryLabel: z.string().trim().max(100).optional(),
  vehicleRegistration: z.string().trim().min(3).max(30),
  availabilityStatus: z.enum(['AVAILABLE','UNAVAILABLE','MAINTENANCE']).default('UNAVAILABLE'),
}).strict();

const emergencySettingSchema = z.object({
  key: z.enum(['emergency_services_phone','blood_bank_contact_phone','ambulance_dispatch_phone']),
  value: phone.or(z.literal('')),
}).strict();

module.exports = {
  ambulanceRequestSchema,
  ambulanceStatusSchema,
  assignmentSchema,
  bloodRequestSchema,
  bloodStatusSchema,
  emergencySettingSchema,
  inventorySchema,
  partnerSchema,
  providerSchema,
  vehicleSchema,
  verificationStatus,
};
