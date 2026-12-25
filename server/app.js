const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const compression = require('compression');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { createClient } = require('@supabase/supabase-js');
const { z } = require('zod');
const { HttpError, asyncRoute } = require('./lib/errors');
const { adminRoles, transitions, canTransition, canAccessOrder, mapService, mapBusiness, mapOrder, mapCreatedOrder, slugify, escapeFilter, escapeXml } = require('./lib/domain');
const { authenticate, optionalAuthenticate, requireRole, validateUuidParam } = require('./middleware/auth');
const { ownedBusiness, activeCategoryById, businessVerificationUpdate, businessImageColumn, getCheckoutFees, notify, audit } = require('./services/marketplace');
const { createSupportMailer } = require('./services/support-email');
const { createBusinessVerificationMailer } = require('./services/business-verification-email');
const {
  businessSchema, serviceSchema, addressSchema, orderSchema, reviewSchema, supportSchema,
  jobListingSchema, jobApplicationSchema, categorySchema,
} = require('./validators/schemas');
const {
  ambulanceRequestSchema, ambulanceStatusSchema, assignmentSchema, bloodRequestSchema,
  bloodStatusSchema, emergencySettingSchema, inventorySchema, partnerSchema, providerSchema,
  vehicleSchema, verificationStatus,
} = require('./validators/emergency');

async function emergencyRpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (!error) return Array.isArray(data) ? data[0] : data;
  if (error.code === '42501') throw new HttpError(403, 'EMERGENCY_FORBIDDEN', 'You are not authorized to perform this emergency-services action');
  if (error.code === 'P0002') throw new HttpError(404, 'EMERGENCY_RESOURCE_NOT_FOUND', 'The requested emergency-services record was not found');
  if (error.code === '23505') throw new HttpError(409, 'EMERGENCY_CONFLICT', 'This emergency-services record conflicts with current data');
  if (['22023','23514'].includes(error.code)) throw new HttpError(409, 'EMERGENCY_STATE_CONFLICT', error.message || 'The emergency-services record is no longer in a compatible state');
  throw error;
}

function emergencyTransitionBody(statusBody) {
  return {
    p_actor_id: statusBody.actorId,
    p_request_id: statusBody.requestId,
    p_status: statusBody.status,
    p_reason: statusBody.reason || '',
    ...(statusBody.estimatedArrivalAt === undefined ? {} : { p_estimated_arrival_at: statusBody.estimatedArrivalAt }),
  };
}

function validateEnvironment() {
  const production = process.env.NODE_ENV === 'production';
  const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'APP_URL', 'CLIENT_ORIGIN'];
  const missing = required.filter((name) => !process.env[name]);
  if (production && missing.length) {
    throw new Error(`Missing required production environment variables: ${missing.join(', ')}`);
  }
  if (process.env.SUPABASE_URL && !/^https:\/\/.+/.test(process.env.SUPABASE_URL) && production) {
    throw new Error('SUPABASE_URL must use HTTPS in production');
  }
  if (production) {
    try {
      const appUrl = new URL(process.env.APP_URL);
      const supabaseUrl = new URL(process.env.SUPABASE_URL);
      const browserSupabaseUrl = new URL(process.env.VITE_SUPABASE_URL);
      const clientOrigins = process.env.CLIENT_ORIGIN.split(',').map((item) => new URL(item.trim()));
      if (appUrl.protocol !== 'https:' || clientOrigins.some((origin) => origin.protocol !== 'https:')) {
        throw new Error('Public application origins must use HTTPS');
      }
      if (supabaseUrl.origin !== browserSupabaseUrl.origin) {
        throw new Error('VITE_SUPABASE_URL must point to the same project as SUPABASE_URL');
      }
      if (!clientOrigins.some((origin) => origin.origin === appUrl.origin)) {
        throw new Error('CLIENT_ORIGIN must include the APP_URL origin');
      }
    } catch {
      throw new Error('SUPABASE_URL, VITE_SUPABASE_URL, APP_URL, and CLIENT_ORIGIN must be valid, matching HTTPS URLs in production');
    }
  }
  return {
    environment: process.env.NODE_ENV || 'development',
    appUrl: process.env.APP_URL || 'http://localhost:5173',
    clientOrigins: (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',').map((item) => {
      try { return new URL(item.trim()).origin; } catch { return item.trim(); }
    }).filter(Boolean),
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    supportMailer: createSupportMailer({
      gmailUser: process.env.GMAIL_USER,
      gmailAppPassword: process.env.GMAIL_APP_PASSWORD,
    }),
    businessVerificationMailer: createBusinessVerificationMailer({
      gmailUser: process.env.GMAIL_USER,
      gmailAppPassword: process.env.GMAIL_APP_PASSWORD,
      appUrl: process.env.APP_URL || 'http://localhost:5173',
    }),
    databaseConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY),
  };
}

async function sendSupportEmail(mailer, ticket, notificationType) {
  if (!ticket.email) return 'no_recipient';
  if (!mailer) return 'not_configured';
  try {
    await mailer(ticket, notificationType);
    return 'sent';
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error',
      message: 'Support email notification failed',
      ticketNumber: ticket.ticket_number,
      notificationType,
      errorCode: error.code || 'SMTP_SEND_FAILED',
    }));
    return 'failed';
  }
}

async function deleteStorageFolder(client, bucket, prefix) {
  const storage = client.storage.from(bucket);
  while (true) {
    const { data, error } = await storage.list(prefix, { limit: 100, offset: 0 });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error(`Unable to list files in ${bucket}/${prefix}`);
    const entries = data;
    if (!entries.length) return;

    const files = entries.filter((entry) => entry.id);
    if (files.length) {
      const { error: removeError } = await storage.remove(files.map((file) => `${prefix}/${file.name}`));
      if (removeError) throw removeError;
      continue;
    }

    const folder = entries.find((entry) => !entry.id);
    if (!folder) return;
    await deleteStorageFolder(client, bucket, `${prefix}/${folder.name}`);
  }
}

function createApp(config = validateEnvironment()) {
  const app = express();
  const supportMailer = config.supportMailer ?? null;
  const businessVerificationMailer = config.businessVerificationMailer ?? null;
  const supabase = config.supabaseClient || (config.databaseConfigured
    ? createClient(config.supabaseUrl, config.supabaseServiceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
    : null);

  app.disable('x-powered-by');
  app.set('trust proxy', config.environment === 'production' ? 1 : false);
  app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: config.environment === 'production' ? {
      directives: {
        connectSrc: ["'self'", ...(config.supabaseUrl ? [new URL(config.supabaseUrl).origin] : []), 'https://www.google-analytics.com', 'https://www.googletagmanager.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.supabase.co'],
        scriptSrc: ["'self'", 'https://www.googletagmanager.com'],
      },
    } : false,
  }));
  app.use(cors({
    origin(origin, callback) {
      if (!origin || config.clientOrigins.includes(origin)) return callback(null, true);
      return callback(new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'This origin is not allowed'));
    },
    credentials: false,
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(compression());
  const rateOptions = {
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again shortly.' } }),
  };
  app.use('/api', rateLimit({ ...rateOptions, windowMs: 60_000, limit: 180 }));
  app.use('/api/auth', rateLimit({ ...rateOptions, windowMs: 15 * 60_000, limit: 30 }));
  app.use('/api/jobs/applications', rateLimit({ ...rateOptions, windowMs: 60 * 60_000, limit: 5 }));
  app.use('/api/emergency/requests', rateLimit({ ...rateOptions, windowMs: 60 * 60_000, limit: 10 }));

  app.get('/api/health', (_req, res) => res.json({
    ok: true,
    service: 'Ask Ambernath API',
    databaseConfigured: config.databaseConfigured,
    time: new Date().toISOString(),
  }));

  app.use('/api', (req, _res, next) => {
    if (!supabase) return next(new HttpError(503, 'DATABASE_NOT_CONFIGURED', 'Marketplace services are not configured yet'));
    req.supabase = supabase;
    next();
  });

  app.get('/api/public-config', (req, res) => res.json({
    supportEmail: process.env.SUPPORT_EMAIL || '',
    supportPhone: process.env.SUPPORT_PHONE || '',
    supportWhatsApp: process.env.SUPPORT_WHATSAPP || '',
    serviceCity: 'Ambernath',
  }));
  app.get('/api/auth/me', (req, res, next) => {
    if (!req.headers.authorization && req.accepts('html')) return res.redirect(302, '/auth');
    return authenticate(req, res, next);
  }, (req, res) => res.json({ user: req.user }));
  app.delete('/api/user/delete-account', authenticate, requireRole('customer', 'business_owner'), asyncRoute(async (req, res) => {
    z.object({ confirmation: z.literal('DELETE') }).strict().parse(req.body);

    const { data: businesses, error: prepareError } = await req.supabase.rpc('prepare_account_deletion', {
      p_user_id: req.user.id,
    });
    if (prepareError?.message?.includes('ACCOUNT_HAS_OPEN_BUSINESS_ORDERS')) {
      throw new HttpError(
        409,
        'ACCOUNT_HAS_OPEN_BUSINESS_ORDERS',
        'Complete, reject, or cancel active orders and resolve pending payment processing before deleting your account.',
      );
    }
    if (prepareError) throw prepareError;

    const preparedBusinesses = z.array(z.object({ business_id: z.string().uuid() })).parse(businesses);
    const businessIds = preparedBusinesses.map((business) => business.business_id);
    for (const businessId of businessIds) {
      await deleteStorageFolder(req.supabase, 'business-media', businessId);
      await deleteStorageFolder(req.supabase, 'verification-documents', businessId);
    }

    if (businessIds.length) {
      const { error: documentsError } = await req.supabase.from('business_documents')
        .delete().in('business_id', businessIds);
      if (documentsError) throw documentsError;
      const { error: favoritesError } = await req.supabase.from('favorites')
        .delete().in('business_id', businessIds);
      if (favoritesError) throw favoritesError;
    }

    const { error: deleteError } = await req.supabase.auth.admin.deleteUser(req.user.id);
    if (deleteError) throw deleteError;
    res.status(204).end();
  }));
  app.patch('/api/profile', authenticate, asyncRoute(async (req, res) => {
    const body = z.object({
      fullName: z.string().trim().min(2).max(100).optional(),
      phone: z.string().trim().regex(/^\+?[0-9 ()-]{8,18}$/).or(z.literal('')).optional(),
    }).refine((value) => Object.keys(value).length > 0, { message: 'At least one profile field is required' }).parse(req.body);
    const patch = {};
    if (body.fullName !== undefined) patch.full_name = body.fullName;
    if (body.phone !== undefined) patch.phone = body.phone || null;
    const { data, error } = await req.supabase.from('profiles').update(patch).eq('id', req.user.id).select('id,full_name,phone,role').single();
    if (error) throw error;
    res.json({ user: { id: data.id, name: data.full_name, phone: data.phone, role: data.role, email: req.user.email } });
  }));
  app.get('/api/categories', asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('categories').select('id,name,slug,icon_key,description,sort_order').eq('is_active', true).order('sort_order');
    if (error) throw error;
    res.json({ categories: data });
  }));
  app.get('/api/checkout-config', asyncRoute(async (req, res) => {
    res.json(await getCheckoutFees(req.supabase));
  }));

  app.get('/api/emergency/settings', asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('emergency_service_settings')
      .select('key,value').eq('is_public', true)
      .in('key', ['emergency_services_phone','blood_bank_contact_phone','ambulance_dispatch_phone']);
    if (error) throw error;
    res.json({ settings: Object.fromEntries((data || []).map((setting) => [setting.key, setting.value])) });
  }));
  app.get('/api/emergency/blood/availability', asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('public_blood_availability')
      .select('blood_group,component_type,available_units,last_inventory_update,verified_partner_count')
      .order('blood_group').order('component_type');
    if (error) throw error;
    res.json({ availability: data || [], verifiedWithinHours: 24 });
  }));
  app.get('/api/emergency/blood/partners', asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('public_verified_blood_partners')
      .select('id,name,contact_phone,address,service_area,partner_type').order('name');
    if (error) throw error;
    res.json({ partners: data || [] });
  }));
  app.get('/api/emergency/blood/partner/overview', authenticate, requireRole('business_owner'), asyncRoute(async (req, res) => {
    const { data: partner, error: partnerError } = await req.supabase.from('blood_bank_partners')
      .select('id,name,contact_name,contact_phone,address,service_area,verification_status,is_active')
      .eq('authorized_user_id', req.user.id).maybeSingle();
    if (partnerError) throw partnerError;
    if (!partner?.is_active || partner.verification_status !== 'VERIFIED') {
      throw new HttpError(403, 'VERIFIED_BLOOD_PARTNER_REQUIRED', 'This account is not linked to an active, verified blood partner');
    }
    const [{ data: inventory, error: inventoryError }, { data: requests, error: requestError }] = await Promise.all([
      req.supabase.from('blood_inventory').select('*').eq('partner_id', partner.id).order('updated_at', { ascending: false }).limit(300),
      req.supabase.from('blood_requests').select('*').eq('partner_id', partner.id).order('created_at', { ascending: false }).limit(100),
    ]);
    if (inventoryError) throw inventoryError;
    if (requestError) throw requestError;
    res.json({ partner, inventory: inventory || [], requests: requests || [] });
  }));
  app.post('/api/emergency/blood/partner/inventory', authenticate, requireRole('business_owner'), asyncRoute(async (req, res) => {
    const body = inventorySchema.parse(req.body);
    const inventory = await emergencyRpc(req.supabase, 'save_blood_inventory', {
      p_actor_id: req.user.id, p_inventory_id: null, p_partner_id: body.partnerId,
      p_blood_group: body.bloodGroup, p_component_type: body.componentType,
      p_component_label: body.componentLabel || '', p_available_units: body.availableUnits,
      p_expiry_date: body.expiryDate, p_collected_at: body.collectedAt || null,
      p_storage_facility: body.storageFacility, p_status: body.status, p_note: body.note || '',
    });
    res.status(201).json({ inventory });
  }));
  app.patch('/api/emergency/blood/partner/inventory/:id', authenticate, requireRole('business_owner'), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = inventorySchema.parse(req.body);
    const inventory = await emergencyRpc(req.supabase, 'save_blood_inventory', {
      p_actor_id: req.user.id, p_inventory_id: req.params.id, p_partner_id: body.partnerId,
      p_blood_group: body.bloodGroup, p_component_type: body.componentType,
      p_component_label: body.componentLabel || '', p_available_units: body.availableUnits,
      p_expiry_date: body.expiryDate, p_collected_at: body.collectedAt || null,
      p_storage_facility: body.storageFacility, p_status: body.status, p_note: body.note || '',
    });
    res.json({ inventory });
  }));
  app.post('/api/emergency/requests/blood', authenticate, asyncRoute(async (req, res) => {
    const body = bloodRequestSchema.parse(req.body);
    const request = await emergencyRpc(req.supabase, 'create_blood_request', {
      p_actor_id: req.user.id,
      p_reference_name: body.requestReferenceName,
      p_blood_group: body.bloodGroup,
      p_component_type: body.componentType,
      p_units: body.unitsRequired,
      p_hospital_name: body.hospitalName,
      p_hospital_location: body.hospitalLocation,
      p_required_at: body.requiredAt,
      p_contact_phone: body.contactPhone,
      p_alternate_phone: body.alternatePhone || '',
      p_urgency: body.urgency,
      p_information: body.additionalInformation || '',
    });
    res.status(201).json({ request });
  }));
  app.post('/api/emergency/requests/ambulance', authenticate, asyncRoute(async (req, res) => {
    const body = ambulanceRequestSchema.parse(req.body);
    const request = await emergencyRpc(req.supabase, 'create_ambulance_request', {
      p_actor_id: req.user.id,
      p_requester_name: body.requesterName,
      p_contact_phone: body.contactPhone,
      p_pickup_location: body.pickupLocation,
      p_pickup_latitude: body.pickupLatitude ?? null,
      p_pickup_longitude: body.pickupLongitude ?? null,
      p_location_consent: body.locationConsent,
      p_destination_hospital: body.destinationHospital || '',
      p_emergency_type: body.emergencyType,
      p_requested_category: body.requestedCategory,
      p_number_of_patients: body.numberOfPatients,
      p_instructions: body.additionalInstructions || '',
    });
    res.status(201).json({ request });
  }));
  app.get('/api/emergency/requests/my', authenticate, asyncRoute(async (req, res) => {
    const [{ data: bloodRequests, error: bloodError }, { data: ambulanceRequests, error: ambulanceError }] = await Promise.all([
      req.supabase.from('blood_requests').select('*').eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(100),
      req.supabase.from('ambulance_requests')
        .select('*,ambulance_providers:assigned_provider_id(name,contact_phone),ambulance_vehicles:assigned_vehicle_id(category,vehicle_registration)')
        .eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(100),
    ]);
    if (bloodError) throw bloodError;
    if (ambulanceError) throw ambulanceError;
    const bloodIds = (bloodRequests || []).map((request) => request.id);
    const ambulanceIds = (ambulanceRequests || []).map((request) => request.id);
    const [bloodHistory, ambulanceHistory] = await Promise.all([
      bloodIds.length ? req.supabase.from('blood_request_status_history').select('request_id,old_status,new_status,note,created_at').in('request_id', bloodIds).order('created_at') : Promise.resolve({ data: [], error: null }),
      ambulanceIds.length ? req.supabase.from('ambulance_status_history').select('request_id,old_status,new_status,note,created_at').in('request_id', ambulanceIds).order('created_at') : Promise.resolve({ data: [], error: null }),
    ]);
    if (bloodHistory.error) throw bloodHistory.error;
    if (ambulanceHistory.error) throw ambulanceHistory.error;
    res.json({
      bloodRequests: (bloodRequests || []).map((request) => ({ ...request, history: (bloodHistory.data || []).filter((item) => item.request_id === request.id) })),
      ambulanceRequests: (ambulanceRequests || []).map((request) => {
        const { ambulance_providers: provider, ambulance_vehicles: vehicle, ...privateRequest } = request;
        const providerAccepted = ['ACCEPTED','EN_ROUTE','ARRIVED','PATIENT_PICKED_UP','COMPLETED'].includes(request.status);
        return {
          ...privateRequest,
          assignedProvider: providerAccepted ? provider : null,
          assignedVehicle: providerAccepted ? vehicle : null,
          history: (ambulanceHistory.data || []).filter((item) => item.request_id === request.id),
        };
      }),
    });
  }));
  app.patch('/api/emergency/blood/requests/:id/status', authenticate, validateUuidParam(), asyncRoute(async (req, res) => {
    const body = bloodStatusSchema.parse(req.body);
    const request = await emergencyRpc(req.supabase, 'update_blood_request_status', {
      p_actor_id: req.user.id, p_request_id: req.params.id, p_status: body.status, p_reason: body.reason || '',
    });
    res.json({ request });
  }));
  app.patch('/api/emergency/ambulance/requests/:id/status', authenticate, validateUuidParam(), asyncRoute(async (req, res) => {
    const body = ambulanceStatusSchema.parse(req.body);
    const request = await emergencyRpc(req.supabase, 'update_ambulance_request_status',
      emergencyTransitionBody({ actorId: req.user.id, requestId: req.params.id, ...body }));
    res.json({ request });
  }));
  app.get('/api/emergency/ambulance/provider/requests', authenticate, asyncRoute(async (req, res) => {
    const { data: provider, error: providerError } = await req.supabase.from('ambulance_providers')
      .select('id').eq('authorized_user_id', req.user.id).eq('is_active', true).eq('verification_status', 'VERIFIED').maybeSingle();
    if (providerError) throw providerError;
    if (!provider) throw new HttpError(403, 'EMERGENCY_PROVIDER_REQUIRED', 'This account is not an active, verified ambulance provider');
    const { data, error } = await req.supabase.from('ambulance_requests')
      .select('*,ambulance_vehicles:assigned_vehicle_id(category,vehicle_registration)')
      .eq('assigned_provider_id', provider.id).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    res.json({ requests: data || [] });
  }));

  app.get('/api/admin/emergency/settings', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('emergency_service_settings')
      .select('key,value,is_public,updated_at').in('key', ['emergency_services_phone','blood_bank_contact_phone','ambulance_dispatch_phone']);
    if (error) throw error;
    res.json({ settings: data || [] });
  }));
  app.patch('/api/admin/emergency/settings', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const body = emergencySettingSchema.parse(req.body);
    const { data, error } = await req.supabase.from('emergency_service_settings').upsert({
      key: body.key, value: body.value, is_public: Boolean(body.value), updated_by: req.user.id, updated_at: new Date().toISOString(),
    }, { onConflict: 'key' }).select('key,value,is_public,updated_at').single();
    if (error) throw error;
    await audit(req.supabase, req.user.id, 'emergency_setting_updated', 'emergency_service_setting', body.key, {});
    res.json({ setting: data });
  }));
  app.get('/api/admin/emergency/blood/requests', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('blood_requests')
      .select('*,profiles:user_id(full_name),blood_bank_partners:partner_id(name),blood_inventory:inventory_id(storage_facility,expiry_date)')
      .order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    res.json({ requests: data || [] });
  }));
  app.get('/api/admin/emergency/blood/partners', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('blood_bank_partners').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ partners: data || [] });
  }));
  app.post('/api/admin/emergency/blood/partners', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const body = partnerSchema.parse(req.body);
    const { data, error } = await req.supabase.from('blood_bank_partners').insert({
      name: body.name, partner_type: body.partnerType, authorized_user_id: body.authorizedUserId || null,
      contact_name: body.contactName || '', contact_phone: body.contactPhone, address: body.address,
      service_area: body.serviceArea, admin_notes: body.adminNotes || '',
    }).select().single();
    if (error) throw error;
    await audit(req.supabase, req.user.id, 'emergency_blood_partner_created', 'blood_bank_partner', data.id, {});
    res.status(201).json({ partner: data });
  }));
  app.patch('/api/admin/emergency/blood/partners/:id/verification', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = z.object({ verificationStatus, adminNotes: z.string().trim().max(1000).optional() }).strict().parse(req.body);
    if (body.verificationStatus !== 'VERIFIED') {
      const { data: activeRequests, error: requestsError } = await req.supabase.from('blood_requests')
        .select('id').eq('partner_id', req.params.id).in('status', ['RESERVED','READY_FOR_COLLECTION']).limit(1);
      if (requestsError) throw requestsError;
      if (activeRequests?.length) throw new HttpError(409, 'PARTNER_HAS_ACTIVE_RESERVATIONS', 'Resolve this partner’s active blood reservations before suspending or rejecting the partner');
    }
    if (body.verificationStatus === 'VERIFIED') {
      const { data: existing, error: existingError } = await req.supabase.from('blood_bank_partners')
        .select('id,authorized_user_id').eq('id', req.params.id).maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new HttpError(404, 'BLOOD_PARTNER_NOT_FOUND', 'Blood partner not found');
      if (existing.authorized_user_id) {
        const { data: partnerUser, error: userError } = await req.supabase.from('profiles')
          .select('id,role,is_active').eq('id', existing.authorized_user_id).maybeSingle();
        if (userError) throw userError;
        if (!partnerUser?.is_active || partnerUser.role !== 'business_owner') {
          throw new HttpError(409, 'PARTNER_USER_INVALID', 'The linked partner must have an active business-owner account');
        }
      }
    }
    const { data, error } = await req.supabase.from('blood_bank_partners').update({
      verification_status: body.verificationStatus, is_active: body.verificationStatus === 'VERIFIED',
      verified_by: body.verificationStatus === 'VERIFIED' ? req.user.id : null,
      verified_at: body.verificationStatus === 'VERIFIED' ? new Date().toISOString() : null,
      ...(body.adminNotes === undefined ? {} : { admin_notes: body.adminNotes }),
    }).eq('id', req.params.id).select().maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'BLOOD_PARTNER_NOT_FOUND', 'Blood partner not found');
    await audit(req.supabase, req.user.id, `emergency_blood_partner_${body.verificationStatus.toLowerCase()}`, 'blood_bank_partner', data.id, {});
    res.json({ partner: data });
  }));
  app.get('/api/admin/emergency/blood/inventory', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('blood_inventory')
      .select('*,blood_bank_partners:partner_id(name,verification_status,is_active)').order('updated_at', { ascending: false }).limit(500);
    if (error) throw error;
    res.json({ inventory: data || [] });
  }));
  app.post('/api/admin/emergency/blood/inventory', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const body = inventorySchema.parse(req.body);
    const inventory = await emergencyRpc(req.supabase, 'save_blood_inventory', {
      p_actor_id: req.user.id, p_inventory_id: null, p_partner_id: body.partnerId,
      p_blood_group: body.bloodGroup, p_component_type: body.componentType,
      p_component_label: body.componentLabel || '', p_available_units: body.availableUnits,
      p_expiry_date: body.expiryDate, p_collected_at: body.collectedAt || null,
      p_storage_facility: body.storageFacility, p_status: body.status, p_note: body.note || '',
    });
    res.status(201).json({ inventory });
  }));
  app.patch('/api/admin/emergency/blood/inventory/:id', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = inventorySchema.parse(req.body);
    const inventory = await emergencyRpc(req.supabase, 'save_blood_inventory', {
      p_actor_id: req.user.id, p_inventory_id: req.params.id, p_partner_id: body.partnerId,
      p_blood_group: body.bloodGroup, p_component_type: body.componentType,
      p_component_label: body.componentLabel || '', p_available_units: body.availableUnits,
      p_expiry_date: body.expiryDate, p_collected_at: body.collectedAt || null,
      p_storage_facility: body.storageFacility, p_status: body.status, p_note: body.note || '',
    });
    res.json({ inventory });
  }));
  app.patch('/api/admin/emergency/blood/requests/:id/status', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = bloodStatusSchema.parse(req.body);
    const request = await emergencyRpc(req.supabase, 'update_blood_request_status', {
      p_actor_id: req.user.id, p_request_id: req.params.id, p_status: body.status, p_reason: body.reason || '',
    });
    res.json({ request });
  }));
  app.post('/api/admin/emergency/blood/requests/:id/reserve', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const { inventoryId } = z.object({ inventoryId: z.string().uuid() }).strict().parse(req.body);
    const request = await emergencyRpc(req.supabase, 'reserve_blood_request', {
      p_actor_id: req.user.id, p_request_id: req.params.id, p_inventory_id: inventoryId,
    });
    res.json({ request });
  }));
  app.get('/api/admin/emergency/ambulance/requests', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('ambulance_requests')
      .select('*,profiles:user_id(full_name),ambulance_providers:assigned_provider_id(name,contact_phone),ambulance_vehicles:assigned_vehicle_id(category,vehicle_registration)')
      .order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    res.json({ requests: data || [] });
  }));
  app.get('/api/admin/emergency/ambulance/providers', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('ambulance_providers')
      .select('*,ambulance_vehicles(*)').order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ providers: data || [] });
  }));
  app.post('/api/admin/emergency/ambulance/providers', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const body = providerSchema.parse(req.body);
    const { data, error } = await req.supabase.from('ambulance_providers').insert({
      name: body.name, authorized_user_id: body.authorizedUserId || null, contact_phone: body.contactPhone,
      service_area: body.serviceArea, admin_notes: body.adminNotes || '',
    }).select().single();
    if (error) throw error;
    await audit(req.supabase, req.user.id, 'emergency_ambulance_provider_created', 'ambulance_provider', data.id, {});
    res.status(201).json({ provider: data });
  }));
  app.patch('/api/admin/emergency/ambulance/providers/:id/verification', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = z.object({ verificationStatus, adminNotes: z.string().trim().max(1000).optional() }).strict().parse(req.body);
    const { data: existing, error: findError } = await req.supabase.from('ambulance_providers')
      .select('id,authorized_user_id').eq('id', req.params.id).maybeSingle();
    if (findError) throw findError;
    if (!existing) throw new HttpError(404, 'AMBULANCE_PROVIDER_NOT_FOUND', 'Ambulance provider not found');
    if (body.verificationStatus !== 'VERIFIED') {
      const { data: activeRequests, error: requestsError } = await req.supabase.from('ambulance_requests')
        .select('id').eq('assigned_provider_id', req.params.id)
        .in('status', ['AMBULANCE_ASSIGNED','ACCEPTED','EN_ROUTE','ARRIVED','PATIENT_PICKED_UP']).limit(1);
      if (requestsError) throw requestsError;
      if (activeRequests?.length) throw new HttpError(409, 'PROVIDER_HAS_ACTIVE_DISPATCHES', 'Resolve or complete this provider’s active dispatches before suspending or rejecting the provider');
    }
    if (body.verificationStatus === 'VERIFIED') {
      if (!existing.authorized_user_id) throw new HttpError(409, 'PROVIDER_USER_REQUIRED', 'Assign an active provider account before verification');
      const { data: providerUser, error: userError } = await req.supabase.from('profiles')
        .select('id,role,is_active').eq('id', existing.authorized_user_id).maybeSingle();
      if (userError) throw userError;
      if (!providerUser?.is_active || providerUser.role !== 'business_owner') {
        throw new HttpError(409, 'PROVIDER_USER_INVALID', 'The assigned provider must have an active business-owner account');
      }
    }
    const { data, error } = await req.supabase.from('ambulance_providers').update({
      verification_status: body.verificationStatus, is_active: body.verificationStatus === 'VERIFIED',
      verified_by: body.verificationStatus === 'VERIFIED' ? req.user.id : null,
      verified_at: body.verificationStatus === 'VERIFIED' ? new Date().toISOString() : null,
      ...(body.adminNotes === undefined ? {} : { admin_notes: body.adminNotes }),
    }).eq('id', req.params.id).select().single();
    if (error) throw error;
    if (body.verificationStatus !== 'VERIFIED') {
      const { error: vehicleError } = await req.supabase.from('ambulance_vehicles')
        .update({ availability_status: 'UNAVAILABLE' }).eq('provider_id', data.id);
      if (vehicleError) throw vehicleError;
    }
    await audit(req.supabase, req.user.id, `emergency_ambulance_provider_${body.verificationStatus.toLowerCase()}`, 'ambulance_provider', data.id, {});
    res.json({ provider: data });
  }));
  app.post('/api/admin/emergency/ambulance/providers/:id/vehicles', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = vehicleSchema.parse(req.body);
    const { data: provider, error: providerError } = await req.supabase.from('ambulance_providers')
      .select('id,is_active,verification_status').eq('id', req.params.id).maybeSingle();
    if (providerError) throw providerError;
    if (!provider?.is_active || provider.verification_status !== 'VERIFIED') {
      throw new HttpError(409, 'PROVIDER_NOT_VERIFIED', 'Verify the provider before registering a vehicle');
    }
    const { data, error } = await req.supabase.from('ambulance_vehicles').insert({
      provider_id: req.params.id, category: body.category, category_label: body.categoryLabel || '',
      vehicle_registration: body.vehicleRegistration, availability_status: body.availabilityStatus,
    }).select().single();
    if (error) throw error;
    await audit(req.supabase, req.user.id, 'emergency_ambulance_vehicle_created', 'ambulance_vehicle', data.id, {});
    res.status(201).json({ vehicle: data });
  }));
  app.post('/api/admin/emergency/ambulance/requests/:id/assign', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = assignmentSchema.parse(req.body);
    const request = await emergencyRpc(req.supabase, 'assign_ambulance_request', {
      p_actor_id: req.user.id, p_request_id: req.params.id, p_provider_id: body.providerId, p_vehicle_id: body.vehicleId,
    });
    res.json({ request });
  }));
  app.patch('/api/admin/emergency/ambulance/requests/:id/status', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = ambulanceStatusSchema.parse(req.body);
    const request = await emergencyRpc(req.supabase, 'update_ambulance_request_status',
      emergencyTransitionBody({ actorId: req.user.id, requestId: req.params.id, ...body }));
    res.json({ request });
  }));

  app.get('/api/news/categories', asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('news_categories')
      .select('id,name,slug,sort_order').eq('is_active', true).order('sort_order');
    if (error) throw error;
    res.json({ categories: data || [] });
  }));

  app.get('/api/news', asyncRoute(async (req, res) => {
    const query = z.object({
      category: z.string().max(80).optional(),
      area: z.string().max(80).optional(),
      q: z.string().max(120).optional(),
      limit: z.coerce.number().int().min(1).max(50).default(20),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);
    let request = req.supabase.from('news_articles')
      .select('*,profiles:user_id(full_name,avatar_url)', { count: 'exact' })
      .eq('status', 'PUBLISHED');
    if (query.category) request = request.eq('category', query.category);
    if (query.area) request = request.ilike('location', `%${query.area}%`);
    if (query.q) request = request.or(`headline.ilike.%${escapeFilter(query.q)}%,description.ilike.%${escapeFilter(query.q)}%`);
    const { data: articles, error, count } = await request.order('is_breaking', { ascending: false })
      .order('published_at', { ascending: false }).range(query.offset, query.offset + query.limit - 1);
    if (error) throw error;
    if (!articles?.length) return res.json({ news: [], total: count || 0, offset: query.offset, limit: query.limit });
    const ids = articles.map((article) => article.id);
    const { data: media, error: mediaError } = await req.supabase.from('news_media')
      .select('id,news_id,media_type,storage_path,mime_type,file_size').in('news_id', ids);
    if (mediaError) throw mediaError;
    const news = await Promise.all(articles.map(async (article) => {
      const itemMedia = (media || []).filter((item) => item.news_id === article.id);
      const publicMedia = await Promise.all(itemMedia.map(async (item) => {
        const { data } = await req.supabase.storage.from('news-media').createSignedUrl(item.storage_path, 300);
        return { id: item.id, type: item.media_type, mimeType: item.mime_type, size: item.file_size, url: data?.signedUrl || null };
      }));
      return {
        id: article.id,
        headline: article.headline,
        description: article.description,
        category: article.category,
        location: article.location,
        incidentAt: article.incident_at,
        sourceReference: article.source_reference,
        status: article.status,
        isBreaking: article.is_breaking,
        publishedAt: article.published_at,
        createdAt: article.created_at,
        publisher: article.profiles?.full_name || 'Community contributor',
        viewCount: article.view_count,
        media: publicMedia,
      };
    }));
    res.json({ news, total: count || 0, offset: query.offset, limit: query.limit });
  }));

  app.post('/api/news/upload', authenticate, asyncRoute(async (req, res) => {
    const body = z.object({
      fileName: z.string().trim().min(1).max(180),
      contentType: z.enum(['image/jpeg','image/png','image/webp','video/mp4','video/webm']),
      size: z.number().int().positive().max(50 * 1024 * 1024),
      mediaType: z.enum(['PHOTO','VIDEO']),
    }).parse(req.body);
    const photoTypes = ['image/jpeg','image/png','image/webp'];
    const videoTypes = ['video/mp4','video/webm'];
    if (body.mediaType === 'PHOTO' && (!photoTypes.includes(body.contentType) || body.size > 10 * 1024 * 1024)) {
      throw new HttpError(400, 'INVALID_PHOTO', 'Photos must be JPG, PNG, or WebP and 10 MB or smaller');
    }
    if (body.mediaType === 'VIDEO' && (!videoTypes.includes(body.contentType) || body.size > 50 * 1024 * 1024)) {
      throw new HttpError(400, 'INVALID_VIDEO', 'Videos must be MP4 or WebM and 50 MB or smaller');
    }
    const extension = ({ 'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/webm':'webm' })[body.contentType];
    const draftId = crypto.randomUUID();
    const mediaFolder = body.mediaType === 'PHOTO' ? 'photos' : 'videos';
    const filePath = `${req.user.id}/draft/${draftId}/${mediaFolder}/${crypto.randomUUID()}.${extension}`;
    const { data, error } = await req.supabase.storage.from('news-media').createSignedUploadUrl(filePath);
    if (error) throw error;
    const { data: media, error: insertError } = await req.supabase.from('news_media').insert({
      user_id: req.user.id,
      media_type: body.mediaType,
      storage_bucket: 'news-media',
      storage_path: filePath,
      mime_type: body.contentType,
      file_size: body.size,
      processing_status: 'UPLOADED',
    }).select('id').single();
    if (insertError) throw insertError;
    res.status(201).json({ mediaId: media.id, bucket: 'news-media', path: filePath, token: data.token, signedUrl: data.signedUrl, contentType: body.contentType });
  }));

  app.post('/api/news', authenticate, asyncRoute(async (req, res) => {
    const body = z.object({
      headline: z.string().trim().min(5).max(180),
      description: z.string().trim().min(20).max(10000),
      categoryId: z.string().uuid(),
      location: z.string().trim().min(2).max(120),
      incidentAt: z.string().datetime().nullable().optional(),
      sourceReference: z.string().trim().max(1000).optional(),
      accuracyConfirmed: z.literal(true),
      mediaIds: z.array(z.string().uuid()).min(2).max(10),
    }).parse(req.body);
    const token = (req.headers.authorization || '').slice(7);
    if (!token || !config.supabaseAnonKey) {
      throw new HttpError(503, 'NEWS_SUBMISSION_UNAVAILABLE', 'Secure news submission is not configured');
    }
    const userSupabase = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await userSupabase.rpc('submit_news', {
      p_user_id: req.user.id,
      p_headline: body.headline,
      p_description: body.description,
      p_category_id: body.categoryId,
      p_location: body.location,
      p_incident_at: body.incidentAt || null,
      p_source_reference: body.sourceReference || '',
      p_media_ids: body.mediaIds,
      p_accuracy_confirmed: body.accuracyConfirmed,
    });
    if (error) {
      if (error.message?.includes('Both a PHOTO and VIDEO')) throw new HttpError(400, 'MEDIA_REQUIRED', 'At least one photo and one video are required');
      throw error;
    }
    res.status(201).json({ news: data, message: 'Your news is awaiting admin review.' });
  }));

  app.get('/api/news/my', authenticate, asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('news_articles')
      .select('*').eq('user_id', req.user.id).order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ news: data || [] });
  }));

  app.delete('/api/news/:id', authenticate, validateUuidParam('id'), asyncRoute(async (req, res) => {
    const { data: article, error: findError } = await req.supabase.from('news_articles')
      .select('id,user_id,status').eq('id', req.params.id).maybeSingle();
    if (findError) throw findError;
    if (!article) throw new HttpError(404, 'NEWS_NOT_FOUND', 'News article not found');
    if (article.user_id !== req.user.id) throw new HttpError(403, 'FORBIDDEN', 'You cannot delete another contributor’s news');
    if (article.status !== 'PENDING_APPROVAL') throw new HttpError(409, 'NEWS_NOT_PENDING', 'Only pending submissions can be deleted');
    const { data: media } = await req.supabase.from('news_media').select('storage_path').eq('news_id', article.id);
    if (media?.length) await req.supabase.storage.from('news-media').remove(media.map((item) => item.storage_path));
    const { error } = await req.supabase.from('news_articles').delete().eq('id', article.id).eq('user_id', req.user.id);
    if (error) throw error;
    res.status(204).end();
  }));

  app.get('/api/admin/news', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const status = z.enum(['PENDING_APPROVAL','APPROVED','PUBLISHED','REJECTED','NEEDS_MORE_INFORMATION','REMOVED','ARCHIVED','ALL']).default('ALL').parse(req.query.status || 'ALL');
    let request = req.supabase.from('news_articles').select('*,profiles:user_id(full_name,phone,avatar_url)').order('created_at', { ascending: false });
    if (status !== 'ALL') request = request.eq('status', status);
    const { data: articles, error } = await request;
    if (error) throw error;
    const ids = (articles || []).map((item) => item.id);
    const { data: media, error: mediaError } = ids.length
      ? await req.supabase.from('news_media').select('*').in('news_id', ids)
      : { data: [], error: null };
    if (mediaError) throw mediaError;
    const result = await Promise.all((articles || []).map(async (article) => {
      const itemMedia = await Promise.all((media || []).filter((item) => item.news_id === article.id).map(async (item) => {
        const { data } = await req.supabase.storage.from('news-media').createSignedUrl(item.storage_path, 300);
        return { ...item, signedUrl: data?.signedUrl || null };
      }));
      return { ...article, media: itemMedia };
    }));
    res.json({ news: result });
  }));

  app.patch('/api/admin/news/:id/status', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = z.object({
      status: z.enum(['APPROVED','PUBLISHED','REJECTED','NEEDS_MORE_INFORMATION','REMOVED','ARCHIVED']),
      reason: z.string().trim().max(1000).optional(),
      isBreaking: z.boolean().optional(),
      adminNotes: z.string().trim().max(5000).optional(),
    }).parse(req.body);
    if (body.status === 'REJECTED' && (!body.reason || body.reason.length < 3)) {
      throw new HttpError(400, 'REJECTION_REASON_REQUIRED', 'A rejection reason is required');
    }
    const { data: article, error: findError } = await req.supabase.from('news_articles')
      .select('*').eq('id', req.params.id).maybeSingle();
    if (findError) throw findError;
    if (!article) throw new HttpError(404, 'NEWS_NOT_FOUND', 'News article not found');
    if (article.user_id === req.user.id) throw new HttpError(403, 'SELF_APPROVAL_FORBIDDEN', 'Administrators cannot approve their own submission');
    const patch = {
      status: body.status,
      is_breaking: body.isBreaking ?? article.is_breaking,
      admin_notes: body.adminNotes ?? article.admin_notes,
      rejection_reason: body.status === 'REJECTED' ? body.reason : '',
      updated_at: new Date().toISOString(),
    };
    if (body.status === 'APPROVED') { patch.approved_by = req.user.id; patch.approved_at = new Date().toISOString(); }
    if (body.status === 'PUBLISHED') {
      if (article.status !== 'APPROVED') throw new HttpError(409, 'APPROVAL_REQUIRED', 'News must be approved before publishing');
      patch.approved_by = article.approved_by || req.user.id;
      patch.published_at = new Date().toISOString();
    }
    const { data, error } = await req.supabase.from('news_articles').update(patch).eq('id', req.params.id).select().single();
    if (error) throw error;
    await req.supabase.from('news_moderation_logs').insert({
      news_id: article.id, admin_id: req.user.id, action: body.status.toLowerCase(),
      old_status: article.status, new_status: body.status, reason: body.reason || '',
    });
    await req.supabase.from('news_notifications').insert({
      user_id: article.user_id, news_id: article.id,
      type: `News ${body.status === 'PUBLISHED' ? 'Published' : body.status === 'REJECTED' ? 'Rejected' : body.status}`,
      title: `News ${body.status.toLowerCase().replaceAll('_',' ')}`,
      message: body.status === 'REJECTED' ? body.reason : `Your news is now ${body.status.toLowerCase().replaceAll('_',' ')}.`,
    });
    await audit(req.supabase, req.user.id, `news_${body.status.toLowerCase()}`, 'news_article', article.id, { reason: body.reason || '' });
    res.json({ news: data });
  }));

  app.post('/api/news/:id/like', authenticate, validateUuidParam('id'), asyncRoute(async (req, res) => {
    const { error } = await req.supabase.from('news_likes').insert({ news_id: req.params.id, user_id: req.user.id });
    if (error) {
      if (error.code === '23505') throw new HttpError(409, 'ALREADY_LIKED', 'You have already liked this news');
      throw error;
    }
    res.status(201).json({ liked: true });
  }));
  app.delete('/api/news/:id/like', authenticate, validateUuidParam('id'), asyncRoute(async (req, res) => {
    const { error } = await req.supabase.from('news_likes').delete().eq('news_id', req.params.id).eq('user_id', req.user.id);
    if (error) throw error;
    res.status(204).end();
  }));
  app.post('/api/news/:id/comments', authenticate, validateUuidParam('id'), asyncRoute(async (req, res) => {
    const body = z.object({ body: z.string().trim().min(1).max(2000), parentId: z.string().uuid().nullable().optional() }).parse(req.body);
    const { data, error } = await req.supabase.from('news_comments').insert({
      news_id: req.params.id, user_id: req.user.id, body: body.body, parent_id: body.parentId || null,
    }).select().single();
    if (error) throw error;
    res.status(201).json({ comment: data });
  }));
  app.post('/api/news/:id/report', authenticate, validateUuidParam('id'), asyncRoute(async (req, res) => {
    const body = z.object({ reason: z.string().trim().min(3).max(1000) }).parse(req.body);
    const { data, error } = await req.supabase.from('news_reports').upsert({
      news_id: req.params.id, user_id: req.user.id, reason: body.reason,
    }, { onConflict: 'news_id,user_id' }).select().single();
    if (error) throw error;
    res.status(201).json({ report: data });
  }));
  app.put('/api/news/:id/bookmark', authenticate, validateUuidParam('id'), asyncRoute(async (req, res) => {
    const { error } = await req.supabase.from('news_bookmarks').upsert({ news_id: req.params.id, user_id: req.user.id }, { onConflict: 'news_id,user_id' });
    if (error) throw error;
    res.json({ bookmarked: true });
  }));
  app.delete('/api/news/:id/bookmark', authenticate, validateUuidParam('id'), asyncRoute(async (req, res) => {
    const { error } = await req.supabase.from('news_bookmarks').delete().eq('news_id', req.params.id).eq('user_id', req.user.id);
    if (error) throw error;
    res.status(204).end();
  }));

  app.get('/api/businesses', asyncRoute(async (req, res) => {
    const filters = z.object({
      q: z.string().max(120).optional(),
      category: z.string().max(80).optional(),
      area: z.string().max(80).optional(),
      sort: z.enum(['relevance', 'rating', 'price']).default('relevance'),
      offset: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(50).default(50),
    }).parse(req.query);
    let query = req.supabase.from('businesses')
      .select('*,categories!inner(name,slug,icon_key,is_active),business_services(*)', { count: 'exact' })
      .eq('is_active', true).eq('verification_status', 'verified').eq('online', true).eq('categories.is_active', true);
    if (filters.category) query = query.eq('categories.slug', filters.category);
    if (filters.area) query = query.ilike('area', `%${filters.area}%`);
    const readOffset = filters.q ? 0 : filters.offset;
    const readLimit = filters.q ? 500 : filters.limit;
    const { data, error, count } = await query.order('created_at', { ascending: false }).range(readOffset, readOffset + readLimit - 1);
    if (error) throw error;
    let businesses = (data || []).map(mapBusiness);
    if (filters.q) {
      const terms = filters.q.toLocaleLowerCase().split(/\s+/).filter(Boolean);
      businesses = businesses.map((business) => {
        const searchable = [business.name, business.category, business.tagline, business.description, business.area, ...business.services.map((service) => service.name)].join(' ').toLocaleLowerCase();
        return { business, score: terms.reduce((score, term) => score + (searchable.includes(term) ? 1 : 0), 0) };
      }).filter((entry) => entry.score > 0).map((entry) => ({ ...entry.business, _score: entry.score }));
      if (filters.sort === 'relevance') businesses.sort((a, b) => b._score - a._score);
      if (filters.sort === 'rating') businesses.sort((a, b) => b.averageRating - a.averageRating);
      if (filters.sort === 'price') businesses.sort((a, b) => a.priceFrom - b.priceFrom);
      const total = businesses.length;
      businesses = businesses.slice(filters.offset, filters.offset + filters.limit);
      businesses = businesses.map(({ _score, ...business }) => business);
      res.json({ businesses, total, offset: filters.offset, limit: filters.limit });
      return;
    }
    if (filters.sort === 'rating') businesses.sort((a, b) => b.averageRating - a.averageRating);
    if (filters.sort === 'price') businesses.sort((a, b) => a.priceFrom - b.priceFrom);
    res.json({ businesses, total: count || businesses.length, offset: filters.offset, limit: filters.limit });
  }));

  app.get('/api/businesses/:slug', asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('businesses')
      .select('*,categories!inner(name,slug,icon_key,is_active),business_services(*),business_hours(*),reviews(id,rating,comment,created_at,profiles(full_name))')
      .eq('slug', req.params.slug).eq('is_active', true).eq('verification_status', 'verified').eq('online', true).eq('categories.is_active', true).maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'BUSINESS_NOT_FOUND', 'This business is not currently available');
    res.json({ business: mapBusiness(data) });
  }));

  app.post('/api/businesses', authenticate, requireRole('business_owner'), asyncRoute(async (req, res) => {
    const body = businessSchema.parse(req.body);
    const slug = `${slugify(body.name)}-${crypto.randomBytes(3).toString('hex')}`;
    const category = await activeCategoryById(req.supabase, body.categoryId);
    if (!category) throw new HttpError(400, 'INVALID_CATEGORY', 'Select an available category');
    const { data: business, error } = await req.supabase.from('businesses').insert({
      owner_id: req.user.id,
      category_id: category.id,
      name: body.name,
      slug,
      tagline: body.tagline,
      description: body.description,
      phone: body.phone,
      whatsapp_phone: body.whatsappPhone || null,
      email: body.email || null,
      address_line: body.addressLine,
      area: body.area,
      city: body.city || 'Ambernath',
      pincode: body.pincode,
      verification_status: 'pending',
      online: false,
    }).select('id').single();
    if (error) throw error;
    if (body.services.length) {
      const services = body.services.map((service, index) => ({
        business_id: business.id,
        name: service.name,
        description: service.description || null,
        price: service.price,
        is_available: true,
        sort_order: index,
      }));
      const result = await req.supabase.from('business_services').insert(services);
      if (result.error) {
        await req.supabase.from('businesses').delete().eq('id', business.id);
        throw result.error;
      }
    }
    await notify(req.supabase, req.user.id, 'business_submitted', 'Business submitted', 'Your business is awaiting verification.', { business_id: business.id });
    const { data: created, error: fetchError } = await req.supabase.from('businesses').select('*,categories(name,slug,icon_key),business_services(*)').eq('id', business.id).single();
    if (fetchError) throw fetchError;
    res.status(201).json({ business: mapBusiness(created) });
  }));

  app.get('/api/owner/businesses', authenticate, requireRole('business_owner'), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('businesses').select('*,categories(name,slug,icon_key),business_services(*),business_hours(*)').eq('owner_id', req.user.id).order('created_at');
    if (error) throw error;
    res.json({ businesses: (data || []).map((row) => mapBusiness(row, true)) });
  }));

  app.patch('/api/owner/businesses/:id/online', authenticate, requireRole('business_owner'), asyncRoute(async (req, res) => {
    const { online } = z.object({ online: z.boolean() }).parse(req.body);
    const business = await ownedBusiness(req.supabase, req.params.id, req.user.id);
    if (online && (business.verification_status !== 'verified' || !business.is_active)) {
      throw new HttpError(409, 'BUSINESS_NOT_ELIGIBLE', 'Only approved, active businesses can go online');
    }
    const { data, error } = await req.supabase.from('businesses').update({ online }).eq('id', business.id)
      .select('*,categories(name,slug,icon_key),business_services(*),business_hours(*)').single();
    if (error) throw error;
    res.json({ business: mapBusiness(data, true) });
  }));
  app.put('/api/owner/businesses/:id/hours', authenticate, requireRole('business_owner'), asyncRoute(async (req, res) => {
    await ownedBusiness(req.supabase, req.params.id, req.user.id);
    const { hours } = z.object({ hours: z.array(z.object({
      dayOfWeek: z.number().int().min(0).max(6),
      isClosed: z.boolean(),
      openTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
      closeTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
    })).length(7) }).parse(req.body);
    const { data, error } = await req.supabase.from('business_hours').upsert(hours.map((hour) => ({
      business_id: req.params.id, day_of_week: hour.dayOfWeek, is_closed: hour.isClosed,
      open_time: hour.isClosed ? null : hour.openTime, close_time: hour.isClosed ? null : hour.closeTime,
    })), { onConflict: 'business_id,day_of_week' }).select();
    if (error) throw error;
    res.json({ hours: data });
  }));

  app.post('/api/owner/businesses/:id/services', authenticate, requireRole('business_owner'), asyncRoute(async (req, res) => {
    await ownedBusiness(req.supabase, req.params.id, req.user.id);
    const body = serviceSchema.parse(req.body);
    const { data, error } = await req.supabase.from('business_services').insert({
      business_id: req.params.id, name: body.name, description: body.description || null, price: body.price,
    }).select().single();
    if (error) throw error;
    res.status(201).json({ service: mapService(data) });
  }));

  app.patch('/api/owner/services/:id', authenticate, requireRole('business_owner'), asyncRoute(async (req, res) => {
    const body = serviceSchema.partial().parse(req.body);
    const { data: current, error: findError } = await req.supabase.from('business_services')
      .select('id,business_id').eq('id', req.params.id).maybeSingle();
    if (findError) throw findError;
    if (!current) throw new HttpError(404, 'SERVICE_NOT_FOUND', 'Service not found');
    await ownedBusiness(req.supabase, current.business_id, req.user.id);
    const changes = {};
    if (body.name !== undefined) changes.name = body.name;
    if (body.description !== undefined) changes.description = body.description;
    if (body.price !== undefined) changes.price = body.price;
    if (body.isAvailable !== undefined) changes.is_available = body.isAvailable;
    const { data, error } = await req.supabase.from('business_services').update(changes).eq('id', current.id).select().single();
    if (error) throw error;
    res.json({ service: mapService(data) });
  }));

  app.get('/api/addresses', authenticate, requireRole('customer'), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('customer_addresses').select('*').eq('customer_id', req.user.id).order('is_default', { ascending: false });
    if (error) throw error;
    res.json({ addresses: data });
  }));
  app.post('/api/addresses', authenticate, requireRole('customer'), asyncRoute(async (req, res) => {
    const body = addressSchema.parse(req.body);
    const { data, error } = await req.supabase.from('customer_addresses').insert({
      customer_id: req.user.id, ...body, is_default: body.is_default || false,
    }).select().single();
    if (error) throw error;
    res.status(201).json({ address: data });
  }));
  app.delete('/api/addresses/:id', authenticate, requireRole('customer'), validateUuidParam(), asyncRoute(async (req, res) => {
    const { error, count } = await req.supabase.from('customer_addresses').delete({ count: 'exact' }).eq('id', req.params.id).eq('customer_id', req.user.id);
    if (error) throw error;
    if (!count) throw new HttpError(404, 'ADDRESS_NOT_FOUND', 'Address not found');
    res.status(204).end();
  }));

  app.get('/api/favorites', authenticate, requireRole('customer'), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('favorites')
      .select('business_id,businesses!inner(*,categories!inner(name,slug,icon_key,is_active),business_services(*))')
      .eq('customer_id', req.user.id)
      .eq('businesses.is_active', true)
      .eq('businesses.verification_status', 'verified')
      .eq('businesses.online', true)
      .eq('businesses.categories.is_active', true);
    if (error) throw error;
    res.json({ businesses: (data || []).map((row) => row.businesses).filter(Boolean).map(mapBusiness) });
  }));
  app.post('/api/favorites/:businessId', authenticate, requireRole('customer'), validateUuidParam('businessId'), asyncRoute(async (req, res) => {
    const { error } = await req.supabase.from('favorites').upsert({ customer_id: req.user.id, business_id: req.params.businessId }, { onConflict: 'customer_id,business_id', ignoreDuplicates: true });
    if (error) throw error;
    res.status(204).end();
  }));
  app.delete('/api/favorites/:businessId', authenticate, requireRole('customer'), validateUuidParam('businessId'), asyncRoute(async (req, res) => {
    const { error } = await req.supabase.from('favorites').delete().eq('customer_id', req.user.id).eq('business_id', req.params.businessId);
    if (error) throw error;
    res.status(204).end();
  }));

  app.get('/api/orders/my', authenticate, requireRole('customer'), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('orders').select('*,order_items(*),order_events(*),reviews(id)').eq('customer_id', req.user.id).order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ orders: (data || []).map(mapOrder) });
  }));
  app.get('/api/orders/business', authenticate, requireRole('business_owner'), asyncRoute(async (req, res) => {
    let query = req.supabase.from('orders').select('*,order_items(*),order_events(*),reviews(id),businesses!inner(owner_id,name)')
      .eq('businesses.owner_id', req.user.id).order('created_at', { ascending: false });
    if (req.query.businessId) query = query.eq('business_id', req.query.businessId);
    const { data, error } = await query;
    if (error) throw error;
    res.json({ orders: (data || []).map(mapOrder) });
  }));
  app.get('/api/orders/admin', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('orders').select('*,order_items(*),order_events(*),reviews(id),businesses(name)').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    res.json({ orders: (data || []).map(mapOrder) });
  }));
  app.post('/api/orders', authenticate, requireRole('customer'), asyncRoute(async (req, res) => {
    const body = orderSchema.parse(req.body);
    const { data: profile, error: profileError } = await req.supabase.from('profiles').select('full_name,phone').eq('id', req.user.id).single();
    if (profileError) throw profileError;
    const userClient = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: req.headers.authorization } },
    });
    const { data, error } = await userClient.rpc('create_order', {
      p_customer_id: req.user.id,
      p_business_id: body.businessId,
      p_items: body.items,
      p_customer_name: body.customerName || profile.full_name,
      p_customer_phone: body.customerPhone || profile.phone,
      p_delivery_address: body.deliveryAddress,
      p_notes: body.notes || '',
      p_payment_method: body.paymentMethod,
      p_idempotency_key: body.idempotencyKey,
    });
    if (error) throw error;
    res.status(201).json({ order: mapCreatedOrder(data) });
  }));
  app.get('/api/orders/:id', authenticate, validateUuidParam(), asyncRoute(async (req, res) => {
    let query = req.supabase.from('orders').select('*,order_items(*),order_events(*),reviews(id),businesses(name,owner_id)');
    if (req.user.role === 'customer') query = query.eq('customer_id', req.user.id);
    else if (req.user.role === 'business_owner') query = query.eq('businesses.owner_id', req.user.id);
    else if (!adminRoles.includes(req.user.role)) throw new HttpError(403, 'FORBIDDEN', 'Access denied');
    const { data, error } = await query.eq('id', req.params.id).maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found');
    res.json({ order: mapOrder(data) });
  }));
  app.patch('/api/orders/:id/status', authenticate, validateUuidParam(), asyncRoute(async (req, res) => {
    const { status, note } = z.object({ status: z.enum(Object.keys(transitions)), note: z.string().max(500).optional() }).parse(req.body);
    if (!adminRoles.includes(req.user.role) && req.user.role !== 'customer' && req.user.role !== 'business_owner') {
      throw new HttpError(403, 'FORBIDDEN', 'Access denied');
    }
    const { data: currentOrder, error: currentOrderError } = await req.supabase.from('orders')
      .select('id,status,customer_id,businesses!inner(owner_id)').eq('id', req.params.id).maybeSingle();
    if (currentOrderError) throw currentOrderError;
    if (!currentOrder) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found');
    if (!canAccessOrder(req.user.role, req.user.id, currentOrder)) throw new HttpError(403, 'FORBIDDEN', 'You cannot update this order');
    if (!canTransition(req.user.role, currentOrder.status, status)) {
      throw new HttpError(400, 'INVALID_ORDER_TRANSITION', `The order cannot move from ${currentOrder.status} to ${status}`);
    }
    const userClient = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: req.headers.authorization } },
    });
    const { data, error } = await userClient.rpc('transition_order', {
      p_order_id: req.params.id,
      p_actor_id: req.user.id,
      p_new_status: status,
      p_note: note || null,
    });
    if (error) throw error;
    res.json({ order: mapOrder(data) });
  }));

  app.post('/api/reviews', authenticate, requireRole('customer'), asyncRoute(async (req, res) => {
    const body = reviewSchema.parse(req.body);
    const { data: order, error: orderError } = await req.supabase.from('orders')
      .select('id,customer_id,business_id,status,businesses(owner_id)')
      .eq('id', body.orderId).eq('customer_id', req.user.id).maybeSingle();
    if (orderError) throw orderError;
    if (!order || order.business_id !== body.businessId || order.status !== 'Completed') {
      throw new HttpError(403, 'REVIEW_NOT_ELIGIBLE', 'A review can only be added to your completed order');
    }
    if (order.businesses?.owner_id === req.user.id) throw new HttpError(403, 'REVIEW_NOT_ELIGIBLE', 'You cannot review your own business');
    const { data, error } = await req.supabase.from('reviews').insert({
      order_id: body.orderId, customer_id: req.user.id, business_id: body.businessId, rating: body.rating, comment: body.comment || '',
    }).select().single();
    if (error) throw error;
    res.status(201).json({ review: data });
  }));
  app.get('/api/notifications', authenticate, asyncRoute(async (req, res) => {
    const [{ data, error }, { data: newsData, error: newsError }, { data: emergencyData, error: emergencyError }] = await Promise.all([
      req.supabase.from('notifications').select('*').eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(100),
      req.supabase.from('news_notifications').select('*').eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(100),
      req.supabase.from('emergency_notifications').select('*').eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(100),
    ]);
    if (error) throw error;
    if (newsError) throw newsError;
    if (emergencyError) throw emergencyError;
    const merged = [...(data || []), ...(newsData || []), ...(emergencyData || [])]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 100);
    res.json({ notifications: merged });
  }));
  app.patch('/api/notifications/:id/read', authenticate, asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('notifications').update({ read_at: new Date().toISOString() })
      .eq('id', req.params.id).eq('user_id', req.user.id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) {
      const { data: newsData, error: newsError } = await req.supabase.from('news_notifications').update({ read_at: new Date().toISOString() })
        .eq('id', req.params.id).eq('user_id', req.user.id).select('id').maybeSingle();
      if (newsError) throw newsError;
      if (!newsData) {
        const { data: emergencyData, error: emergencyError } = await req.supabase.from('emergency_notifications').update({ read_at: new Date().toISOString() })
          .eq('id', req.params.id).eq('user_id', req.user.id).select('id').maybeSingle();
        if (emergencyError) throw emergencyError;
        if (!emergencyData) throw new HttpError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
      }
    }
    res.status(204).end();
  }));
  app.post('/api/support', optionalAuthenticate, asyncRoute(async (req, res) => {
    const body = supportSchema.parse(req.body);
    const { data, error } = await req.supabase.from('support_requests').insert({
      user_id: req.user?.id || null, name: body.name, phone: body.phone, email: body.email,
      subject: body.subject, message: body.message,
    }).select('ticket_number').single();
    if (error) throw error;
    const emailNotification = await sendSupportEmail(supportMailer, {
      ...body,
      status: 'open',
      ticket_number: data.ticket_number,
    }, 'ticket_created');
    res.status(201).json({ message: 'Support request submitted', ticketNumber: data.ticket_number, emailNotification });
  }));
  app.get('/api/support/mine', authenticate, asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('support_requests')
      .select('ticket_number,subject,status,message,created_at,updated_at')
      .eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    res.json({ requests: data });
  }));
  app.get('/api/jobs', asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('job_listings').select('*')
      .eq('is_active', true).eq('approval_status', 'approved')
      .order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    res.json({ jobs: data });
  }));
  app.get('/api/jobs/mine', authenticate, requireRole('customer', 'business_owner'), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('job_listings').select('*')
      .eq('owner_id', req.user.id).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    res.json({ jobs: data });
  }));
  app.post('/api/jobs', authenticate, requireRole('customer', 'business_owner'), asyncRoute(async (req, res) => {
    const body = jobListingSchema.parse(req.body);
    const { data, error } = await req.supabase.from('job_listings').insert({
      title: body.title, description: body.description, location: body.location,
      employment_type: body.employmentType, wage_min: body.wageMin, wage_max: body.wageMax,
      wage_period: body.wagePeriod, requirements: body.requirements, owner_id: req.user.id,
      approval_status: 'pending', is_active: false,
    }).select().single();
    if (error) throw error;
    res.status(201).json({ job: data });
  }));
  app.post('/api/jobs/applications', optionalAuthenticate, asyncRoute(async (req, res) => {
    const body = jobApplicationSchema.parse(req.body);
    const { data: job, error: jobError } = await req.supabase.from('job_listings').select('id')
      .eq('id', body.jobId).eq('is_active', true).eq('approval_status', 'approved').maybeSingle();
    if (jobError) throw jobError;
    if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', 'This job is no longer available');
    const { error } = await req.supabase.from('job_applications').insert({
      job_id: body.jobId, user_id: req.user?.id || null, name: body.name, phone: body.phone,
      email: body.email || null, message: body.message,
    });
    if (error) throw error;
    res.status(201).json({ message: 'Your application has been received' });
  }));

  app.get('/api/admin/metrics', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);
    const counts = await Promise.all([
      req.supabase.from('profiles').select('*', { count: 'exact', head: true }),
      req.supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('role', 'customer'),
      req.supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('role', 'business_owner'),
      req.supabase.from('businesses').select('*', { count: 'exact', head: true }),
      req.supabase.from('businesses').select('*', { count: 'exact', head: true }).eq('verification_status', 'pending'),
      req.supabase.from('businesses').select('*', { count: 'exact', head: true }).eq('verification_status', 'verified'),
      req.supabase.from('businesses').select('*', { count: 'exact', head: true }).eq('verification_status', 'verified').eq('is_active', true).eq('online', true),
      req.supabase.from('orders').select('*', { count: 'exact', head: true }),
      req.supabase.from('orders').select('*', { count: 'exact', head: true }).gte('created_at', startOfToday.toISOString()),
      req.supabase.from('orders').select('total').eq('status', 'Completed'),
      req.supabase.from('support_requests').select('*', { count: 'exact', head: true }).eq('status', 'open'),
    ]);
    const failed = counts.find((result) => result.error);
    if (failed) throw failed.error;
    const completedRevenue = (counts[9].data || []).reduce((total, order) => total + Number(order.total), 0);
    res.json({
      metrics: {
        users: counts[0].count || 0, customers: counts[1].count || 0, owners: counts[2].count || 0,
        businesses: counts[3].count || 0, pendingVerifications: counts[4].count || 0,
        verifiedBusinesses: counts[5].count || 0, onlineBusinesses: counts[6].count || 0,
        totalOrders: counts[7].count || 0, ordersToday: counts[8].count || 0,
        completedRevenue, openSupport: counts[10].count || 0,
      },
    });
  }));
  app.get('/api/admin/businesses', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    let query = req.supabase.from('businesses').select('*,categories(name,slug),profiles!businesses_owner_id_fkey(full_name),business_documents(id,document_type,verification_status)').order('created_at', { ascending: false });
    if (req.query.status) query = query.eq('verification_status', req.query.status);
    if (req.query.q) query = query.or(`name.ilike.%${escapeFilter(req.query.q)}%,area.ilike.%${escapeFilter(req.query.q)}%`);
    const { data, error } = await query.limit(200);
    if (error) throw error;
    res.json({ businesses: (data || []).map((row) => ({ ...mapBusiness(row, true), ownerId: row.owner_id, ownerName: row.profiles?.full_name || '', documents: row.business_documents || [] })) });
  }));
  app.patch('/api/admin/businesses/:id/verification', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = z.object({ verificationStatus: z.enum(['verified', 'rejected', 'suspended', 'pending']), approvalNotes: z.string().max(1000).optional() }).parse(req.body);
    const { data: previous, error: previousError } = await req.supabase.from('businesses')
      .select('verification_status').eq('id', req.params.id).maybeSingle();
    if (previousError) throw previousError;
    if (!previous) throw new HttpError(404, 'BUSINESS_NOT_FOUND', 'Business not found');
    const { data, error } = await req.supabase.from('businesses')
      .update(businessVerificationUpdate(body.verificationStatus, body.approvalNotes))
      .eq('id', req.params.id).select('id,owner_id,name,slug,verification_status,online').maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'BUSINESS_NOT_FOUND', 'Business not found');
    await audit(req.supabase, req.user.id, `business_${body.verificationStatus}`, 'business', data.id, { note: body.approvalNotes });
    await notify(req.supabase, data.owner_id, 'business_status', 'Business status updated', `Your business "${data.name}" is ${data.verification_status}.`, { business_id: data.id });
    let announcementEmail = { status: 'not_sent', recipients: 0, sent: 0 };
    if (body.verificationStatus === 'verified' && previous.verification_status !== 'verified') {
      if (!businessVerificationMailer) {
        announcementEmail.status = 'not_configured';
      } else {
        try {
          announcementEmail = await businessVerificationMailer(req.supabase, data);
        } catch (emailError) {
          console.error(JSON.stringify({
            level: 'error',
            message: 'Business verification announcement could not be prepared',
            businessId: data.id,
            errorCode: emailError.code || 'ANNOUNCEMENT_PREPARATION_FAILED',
          }));
          announcementEmail.status = 'failed';
        }
      }
    }
    res.json({ business: data, announcementEmail });
  }));
  app.patch('/api/admin/businesses/:id/online', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const { online } = z.object({ online: z.boolean() }).parse(req.body);
    const { data, error } = await req.supabase.from('businesses').update({ online })
      .eq('id', req.params.id).eq('verification_status', 'verified').eq('is_active', true)
      .select('id,online,verification_status').maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(409, 'BUSINESS_NOT_ELIGIBLE', 'Only approved, active businesses can be put online');
    await audit(req.supabase, req.user.id, online ? 'business_online' : 'business_offline', 'business', req.params.id, {});
    res.json({ business: data });
  }));
  app.get('/api/admin/users', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    let query = req.supabase.from('profiles').select('id,full_name,phone,role,is_active,created_at').order('created_at', { ascending: false });
    if (req.query.q) query = query.or(`full_name.ilike.%${escapeFilter(req.query.q)}%,phone.ilike.%${escapeFilter(req.query.q)}%`);
    const { data, error } = await query.limit(200);
    if (error) throw error;
    res.json({ users: data });
  }));
  app.patch('/api/admin/users/:id/active', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    if (req.params.id === req.user.id && !isActive) throw new HttpError(409, 'SELF_DEACTIVATION_BLOCKED', 'You cannot deactivate your own administrator account here');
    const { data, error } = await req.supabase.from('profiles').select('id,role').eq('id', req.params.id).maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found');
    if (data.role === 'super_admin' && !isActive) throw new HttpError(409, 'SUPER_ADMIN_PROTECTED', 'A super admin cannot be deactivated here');
    const result = await req.supabase.from('profiles').update({ is_active: isActive }).eq('id', data.id).select('id,role,is_active').single();
    if (result.error) throw result.error;
    await audit(req.supabase, req.user.id, isActive ? 'user_activated' : 'user_deactivated', 'profile', data.id, {});
    res.json({ user: result.data });
  }));
  app.get('/api/admin/categories', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('categories').select('*').order('sort_order');
    if (error) throw error;
    res.json({ categories: data });
  }));
  app.post('/api/admin/categories', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const body = categorySchema.parse(req.body);
    const { data, error } = await req.supabase.from('categories').insert({
      name: body.name, slug: slugify(body.name), icon_key: body.iconKey, description: body.description, sort_order: body.sortOrder,
    }).select().single();
    if (error) throw error;
    await audit(req.supabase, req.user.id, 'category_created', 'category', data.id, {});
    res.status(201).json({ category: data });
  }));
  app.patch('/api/admin/categories/:id', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const body = categorySchema.partial().parse(req.body);
    const patch = {};
    if (body.name !== undefined) { patch.name = body.name; patch.slug = slugify(body.name); }
    if (body.iconKey !== undefined) patch.icon_key = body.iconKey;
    if (body.description !== undefined) patch.description = body.description;
    if (body.sortOrder !== undefined) patch.sort_order = body.sortOrder;
    if (body.isActive !== undefined) patch.is_active = body.isActive;
    const { data, error } = await req.supabase.from('categories').update(patch).eq('id', req.params.id).select().maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    await audit(req.supabase, req.user.id, 'category_updated', 'category', data.id, {});
    res.json({ category: data });
  }));
  app.get('/api/admin/settings', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('app_settings')
      .select('key,value').in('key', ['platform_fee', 'delivery_fee', 'service_city']);
    if (error) throw error;
    res.json({ settings: Object.fromEntries((data || []).map((setting) => [setting.key, setting.value])) });
  }));
  app.patch('/api/admin/settings/:key', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const key = z.enum(['platform_fee', 'delivery_fee']).parse(req.params.key);
    const { value } = z.object({ value: z.number().min(0).max(100000) }).parse(req.body);
    const { data, error } = await req.supabase.from('app_settings')
      .upsert({ key, value }, { onConflict: 'key' }).select('key,value').single();
    if (error) throw error;
    await audit(req.supabase, req.user.id, 'platform_setting_updated', 'app_setting', null, { key, value });
    res.json({ setting: data });
  }));
  app.get('/api/admin/activity', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('admin_activity').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    res.json({ activity: data });
  }));
  app.get('/api/admin/support', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('support_requests').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    res.json({ requests: data });
  }));
  app.get('/api/admin/jobs', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('job_listings').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    res.json({ jobs: data });
  }));
  app.post('/api/admin/jobs', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const body = jobListingSchema.parse(req.body);
    const { data, error } = await req.supabase.from('job_listings').insert({
      title: body.title, description: body.description, location: body.location,
      employment_type: body.employmentType, wage_min: body.wageMin, wage_max: body.wageMax,
      wage_period: body.wagePeriod, requirements: body.requirements, is_active: body.isActive,
      approval_status: 'approved',
    }).select().single();
    if (error) throw error;
    await audit(req.supabase, req.user.id, 'job_listing_created', 'job_listing', data.id, {});
    res.status(201).json({ job: data });
  }));
  app.patch('/api/admin/jobs/:id', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const change = z.union([
      z.object({ isActive: z.boolean() }).strict(),
      z.object({ approvalStatus: z.enum(['approved', 'rejected']) }).strict(),
    ]).parse(req.body);
    const updates = 'approvalStatus' in change
      ? { approval_status: change.approvalStatus, is_active: change.approvalStatus === 'approved' }
      : { is_active: change.isActive, ...(change.isActive ? { approval_status: 'approved' } : {}) };
    const { data, error } = await req.supabase.from('job_listings')
      .update(updates).eq('id', req.params.id).select().maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'JOB_NOT_FOUND', 'Job listing not found');
    await audit(req.supabase, req.user.id, data.is_active ? 'job_listing_published' : 'job_listing_closed', 'job_listing', data.id, {});
    res.json({ job: data });
  }));
  app.get('/api/admin/job-applications', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('job_applications')
      .select('*,job_listings(title)').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    res.json({ applications: data });
  }));
  app.get('/api/admin/reviews', authenticate, requireRole(...adminRoles), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('reviews').select('*,profiles(full_name),businesses(name)').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    res.json({ reviews: data });
  }));
  app.patch('/api/admin/support/:id', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const { status } = z.object({ status: z.enum(['open', 'in_progress', 'resolved']) }).parse(req.body);
    const { data: current, error: currentError } = await req.supabase.from('support_requests')
      .select('*').eq('id', req.params.id).maybeSingle();
    if (currentError) throw currentError;
    if (!current) throw new HttpError(404, 'SUPPORT_NOT_FOUND', 'Support request not found');
    const { data, error } = await req.supabase.from('support_requests').update({ status }).eq('id', req.params.id).select().maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'SUPPORT_NOT_FOUND', 'Support request not found');
    await audit(req.supabase, req.user.id, `support_${status}`, 'support_request', data.id, {});
    const emailNotification = current.status === status
      ? 'not_needed'
      : await sendSupportEmail(supportMailer, data, 'status_update');
    res.json({ request: data, emailNotification });
  }));
  app.patch('/api/admin/reviews/:id', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const { isVisible } = z.object({ isVisible: z.boolean() }).parse(req.body);
    const { data, error } = await req.supabase.from('reviews').update({ is_visible: isVisible }).eq('id', req.params.id).select().maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'REVIEW_NOT_FOUND', 'Review not found');
    await audit(req.supabase, req.user.id, isVisible ? 'review_restored' : 'review_hidden', 'review', data.id, {});
    res.json({ review: data });
  }));
  app.get('/api/admin/documents/:id/signed-url', authenticate, requireRole(...adminRoles), validateUuidParam(), asyncRoute(async (req, res) => {
    const { data: document, error: findError } = await req.supabase.from('business_documents')
      .select('file_url').eq('id', req.params.id).maybeSingle();
    if (findError) throw findError;
    if (!document) throw new HttpError(404, 'DOCUMENT_NOT_FOUND', 'Verification document not found');
    const { data, error } = await req.supabase.storage.from('verification-documents').createSignedUrl(document.file_url, 60);
    if (error) throw error;
    res.json({ signedUrl: data.signedUrl, expiresIn: 60 });
  }));

  app.post('/api/owner/businesses/:id/upload', authenticate, requireRole('business_owner'), asyncRoute(async (req, res) => {
    const body = z.object({
      fileName: z.string().max(120),
      contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
      size: z.number().int().positive().max(10 * 1024 * 1024),
      documentType: z.enum(['logo', 'cover', 'shop_inside', 'service', 'verification']).default('logo'),
      serviceId: z.string().uuid().optional(),
    }).parse(req.body);
    const business = await ownedBusiness(req.supabase, req.params.id, req.user.id);
    if (body.documentType === 'verification' && body.contentType !== 'application/pdf') {
      throw new HttpError(400, 'INVALID_FILE_TYPE', 'Verification documents must be PDF files');
    }
    if (body.documentType !== 'verification' && body.contentType === 'application/pdf') {
      throw new HttpError(400, 'INVALID_FILE_TYPE', 'Business images must be JPG, PNG, or WebP files');
    }
    if (body.documentType !== 'verification' && body.size > 5 * 1024 * 1024) {
      throw new HttpError(400, 'FILE_TOO_LARGE', 'Business images must be 5 MB or smaller');
    }
    if (body.documentType === 'service' && !body.serviceId) {
      throw new HttpError(400, 'SERVICE_REQUIRED', 'Choose the service this photo belongs to');
    }
    let service;
    if (body.documentType === 'service') {
      const { data, error } = await req.supabase.from('business_services')
        .select('id').eq('id', body.serviceId).eq('business_id', business.id).maybeSingle();
      if (error) throw error;
      if (!data) throw new HttpError(404, 'SERVICE_NOT_FOUND', 'Service not found for this business');
      service = data;
    }
    const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' })[body.contentType];
    const bucket = body.documentType === 'verification' ? 'verification-documents' : 'business-media';
    const filePath = `${req.params.id}/${crypto.randomUUID()}.${extension}`;
    const { data, error } = await req.supabase.storage.from(bucket).createSignedUploadUrl(filePath);
    if (error) throw error;
    let publicUrl = null;
    if (bucket === 'business-media') {
      publicUrl = req.supabase.storage.from(bucket).getPublicUrl(filePath).data.publicUrl;
      const column = businessImageColumn(body.documentType);
      if (column) {
        const update = await req.supabase.from('businesses').update({ [column]: publicUrl }).eq('id', req.params.id);
        if (update.error) throw update.error;
      }
      if (service) {
        const update = await req.supabase.from('business_services').update({ image_url: publicUrl })
          .eq('id', service.id).eq('business_id', business.id);
        if (update.error) throw update.error;
      }
    }
    if (body.documentType === 'verification') {
      const insertResult = await req.supabase.from('business_documents').insert({
        business_id: req.params.id, document_type: 'verification', file_url: filePath, verification_status: 'pending',
      });
      if (insertResult.error) throw insertResult.error;
    }
    res.status(201).json({ bucket, path: filePath, token: data.token, signedUrl: data.signedUrl, contentType: body.contentType, publicUrl });
  }));

  app.get('/sitemap.xml', asyncRoute(async (req, res) => {
    if (!supabase) throw new HttpError(503, 'DATABASE_NOT_CONFIGURED', 'Marketplace services are not configured yet');
    const { data, error } = await supabase.from('businesses').select('slug,categories!inner(is_active)').eq('is_active', true).eq('verification_status', 'verified').eq('online', true).eq('categories.is_active', true).limit(500);
    if (error) throw error;
    const urls = ['/', '/explore', '/ask', '/terms', '/privacy', '/cancellation', ...(data || []).map((item) => `/business/${item.slug}`)];
    const xml = urls.map((url) => `<url><loc>${escapeXml(new URL(url, config.appUrl).toString())}</loc></url>`).join('');
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${xml}</urlset>`);
  }));
  app.get('/robots.txt', (_req, res) => res.type('text/plain').send([
    'User-agent: *',
    'Allow: /',
    'Disallow: /account',
    'Disallow: /orders',
    'Disallow: /admin',
    'Disallow: /business',
    'Disallow: /checkout',
    'Disallow: /auth',
    `Sitemap: ${new URL('/sitemap.xml', config.appUrl).toString()}`,
  ].join('\n')));

  const distPath = path.join(__dirname, '..', 'client', 'dist');
  if (config.environment === 'production') {
    app.use(express.static(distPath, {
      maxAge: '1h',
      index: false,
      setHeaders(res, filePath) {
        if (path.basename(filePath) === 'index.html') res.setHeader('Cache-Control', 'no-cache');
        else if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
  app.use((req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Route not found')));
  app.use((error, req, res, _next) => {
    const malformedJson = error instanceof SyntaxError && error.status === 400 && 'body' in error;
    const status = error instanceof HttpError ? error.status : error.name === 'ZodError' || malformedJson ? 400 : 500;
    const code = error instanceof HttpError ? error.code : error.name === 'ZodError' ? 'VALIDATION_ERROR' : malformedJson ? 'INVALID_JSON' : 'INTERNAL_ERROR';
    const fields = error.name === 'ZodError'
      ? Object.fromEntries(error.issues.map((issue) => [issue.path.join('.'), issue.message]))
      : undefined;
    if (status >= 500) console.error(JSON.stringify({ level: 'error', method: req.method, path: req.path, code, errorType: error.name || 'Error' }));
    const safeMessage = error instanceof HttpError ? error.message : status >= 500 ? 'The request could not be completed. Please try again.' : error.message;
    res.status(status).json({ error: { code, message: safeMessage, ...(fields ? { fields } : {}) } });
  });
  return app;
}

module.exports = {
  createApp, validateEnvironment, transitions, canTransition, canAccessOrder,
  mapBusiness, mapOrder, mapCreatedOrder, businessSchema, orderSchema, jobListingSchema, jobApplicationSchema,
  HttpError, requireRole, deleteStorageFolder,
};
