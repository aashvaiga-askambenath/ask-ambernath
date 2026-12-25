const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  businessSchema, canAccessOrder, canTransition, createApp, jobApplicationSchema, jobListingSchema,
  mapBusiness, mapCreatedOrder, mapOrder, orderSchema, requireRole, validateEnvironment,
} = require('./app');
const { activeCategoryById, businessVerificationUpdate, businessImageColumn, getCheckoutFees } = require('./services/marketplace');
const { createSupportMailer } = require('./services/support-email');
const { createBusinessVerificationMailer, listActiveVerifiedEmails } = require('./services/business-verification-email');
const { supportSchema } = require('./validators/schemas');
const {
  ambulanceRequestSchema, emergencySettingSchema, bloodRequestSchema, inventorySchema, vehicleSchema,
} = require('./validators/emergency');

test('order action buttons use clear imperative labels without changing status values', async () => {
  const { orderActionLabel } = await import('../client/src/orderActions.mjs');
  for (const [status, label] of [
    ['Accepted', 'Accept'],
    ['Rejected', 'Reject'],
    ['Scheduled', 'Schedule'],
    ['Cancelled', 'Cancel'],
    ['Completed', 'Complete'],
  ]) {
    assert.equal(orderActionLabel('business_owner', status), label);
  }
  assert.equal(orderActionLabel('customer', 'Cancelled'), 'Cancel order');
  assert.equal(orderActionLabel('customer', 'Accepted'), 'Accepted');
});

test('guests go straight to signup from an order action and return to the selected service', async () => {
  const { orderEntryPath } = await import('../client/src/orderNavigation.mjs');
  const businessId = '57fbd44c-7e22-4dc1-b9ce-a9854872d124';
  const serviceId = '20c14d44-ea2f-4d87-a046-535ab6ff16c8';
  const guestPath = orderEntryPath(null, businessId, serviceId);
  const guestUrl = new URL(guestPath, 'https://askambernath.test');
  assert.equal(guestUrl.pathname, '/auth');
  assert.equal(guestUrl.searchParams.get('mode'), 'signup');
  assert.equal(guestUrl.searchParams.get('next'), `/checkout?business=${businessId}&service=${serviceId}`);
  assert.equal(orderEntryPath({ id: 'customer-id' }, businessId, serviceId), `/checkout?business=${businessId}&service=${serviceId}`);
});

test('public business shape never reports ineligible businesses as online', () => {
  const business = mapBusiness({
    id: 'id',
    name: 'Local Water',
    is_active: true,
    verification_status: 'verified',
    online: false,
    categories: { name: 'Water', slug: 'water' },
    business_services: [
      { id: 'available', name: 'Can', price: '40', is_available: true },
      { id: 'hidden', name: 'Hidden', price: '12', is_available: false },
    ],
  });
  assert.equal(business.online, false);
  assert.equal(business.priceFrom, 40);
  assert.deepEqual(business.services.map((service) => service.id), ['available']);
});

test('business profiles expose outside and inside shop photos', () => {
  const business = mapBusiness({
    cover_image_url: 'https://images.example/shop-outside.jpg',
    shop_inside_image_url: 'https://images.example/shop-inside.jpg',
  });
  assert.equal(business.coverImageUrl, 'https://images.example/shop-outside.jpg');
  assert.equal(business.shopInsideImageUrl, 'https://images.example/shop-inside.jpg');
});

test('shop image uploads are saved to their own business profile columns', () => {
  assert.equal(businessImageColumn('cover'), 'cover_image_url');
  assert.equal(businessImageColumn('shop_inside'), 'shop_inside_image_url');
  assert.equal(businessImageColumn('logo'), 'logo_url');
  assert.equal(businessImageColumn('service'), null);
});

test('service photo uploads require an owned service and save its public image URL', async () => {
  const businessId = '57fbd44c-7e22-4dc1-b9ce-a9854872d124';
  const serviceId = '20c14d44-ea2f-4d87-a046-535ab6ff16c8';
  const otherServiceId = 'e6177141-86a9-493c-9cb6-0887cc3cfa37';
  const calls = { imageUpdates: [], signedUploads: [] };
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'owner-id' } }, error: null }),
    },
    from(table) {
      const filters = [];
      const query = {
        select: () => query,
        eq: (column, value) => { filters.push([column, value]); return query; },
        maybeSingle: async () => {
          if (table === 'profiles') return { data: { id: 'owner-id', role: 'business_owner', is_active: true }, error: null };
          if (table === 'businesses') return { data: { id: businessId }, error: null };
          if (table === 'business_services') {
            const matches = filters.some(([column, value]) => column === 'id' && value === serviceId) &&
              filters.some(([column, value]) => column === 'business_id' && value === businessId);
            return { data: matches ? { id: serviceId } : null, error: null };
          }
          throw new Error(`Unexpected table: ${table}`);
        },
        update: (values) => {
          calls.imageUpdates.push({ table, values, filters });
          return query;
        },
        then(resolve, reject) {
          return Promise.resolve({ error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    storage: {
      from: (bucket) => ({
        createSignedUploadUrl: async (filePath) => {
          calls.signedUploads.push({ bucket, filePath });
          return { data: { token: 'upload-token', signedUrl: 'https://storage.example/upload' }, error: null };
        },
        getPublicUrl: (filePath) => ({ data: { publicUrl: `https://storage.example/${filePath}` } }),
      }),
    },
  };
  const app = createApp({ environment: 'test', clientOrigins: [], databaseConfigured: true, supabaseClient: client });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const endpoint = `http://127.0.0.1:${server.address().port}/api/owner/businesses/${businessId}/upload`;
    const upload = (id) => fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'service.jpg',
        contentType: 'image/jpeg',
        size: 1024,
        documentType: 'service',
        serviceId: id,
      }),
    });

    const uploaded = await upload(serviceId);
    assert.equal(uploaded.status, 201);
    const result = await uploaded.json();
    assert.equal(result.bucket, 'business-media');
    assert.ok(result.path.startsWith(`${businessId}/`));
    assert.equal(calls.imageUpdates[0].table, 'business_services');
    assert.equal(calls.imageUpdates[0].values.image_url, result.publicUrl);

    const missing = await upload(otherServiceId);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, 'SERVICE_NOT_FOUND');
    assert.equal(calls.signedUploads.length, 1);
    assert.equal(calls.imageUpdates.length, 1);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('business eligibility requires verified, active and explicitly online', () => {
  for (const fields of [
    { is_active: false, verification_status: 'verified', online: true },
    { is_active: true, verification_status: 'pending', online: true },
    { is_active: true, verification_status: 'verified', online: false },
  ]) {
    assert.equal(mapBusiness(fields).online, false);
  }
  assert.equal(mapBusiness({ is_active: true, verification_status: 'verified', online: true }).online, true);
});

test('business onboarding schema validates required fields and bounds', () => {
  const valid = {
    name: 'Ambernath Electric',
    categoryId: '1fd49958-bfa1-4b76-bda4-6ad3a8e29192',
    phone: '9876543210',
    addressLine: 'Station Road',
    area: 'Ambernath East',
    pincode: '421501',
    services: [{ name: 'Visit', price: 150 }],
  };
  assert.equal(businessSchema.parse(valid).services[0].price, 150);
  assert.throws(() => businessSchema.parse({ ...valid, pincode: '42150' }));
  assert.throws(() => businessSchema.parse({ ...valid, services: [{ name: 'Visit', price: -1 }] }));
});

test('job listings validate wage ranges, wage periods and employment types', () => {
  const valid = {
    title: 'Customer support associate',
    description: 'Help local customers find services and follow up on open questions.',
    location: 'Ambernath',
    employmentType: 'full_time',
    wageMin: 18000,
    wageMax: 24000,
    wagePeriod: 'month',
  };
  assert.equal(jobListingSchema.parse(valid).wagePeriod, 'month');
  assert.throws(() => jobListingSchema.parse({ ...valid, wageMin: 25000 }));
  assert.throws(() => jobListingSchema.parse({ ...valid, wagePeriod: 'year' }));
  assert.throws(() => jobListingSchema.parse({ ...valid, employmentType: 'volunteer' }));
});

test('job applications validate contact data and job identifiers', () => {
  const application = {
    jobId: '57fbd44c-7e22-4dc1-b9ce-a9854872d124',
    name: 'Local applicant',
    phone: '+919876543210',
    message: 'I have customer service experience.',
  };
  assert.equal(jobApplicationSchema.parse(application).name, 'Local applicant');
  assert.throws(() => jobApplicationSchema.parse({ ...application, jobId: 'not-a-uuid' }));
  assert.throws(() => jobApplicationSchema.parse({ ...application, phone: 'bad' }));
});

test('support tickets require a valid email address for email status updates', () => {
  const ticket = {
    name: 'Local user',
    phone: '9876543210',
    subject: 'Need local help',
    message: 'Please help me find a nearby service.',
  };
  assert.equal(supportSchema.parse({ ...ticket, email: 'user@gmail.com' }).email, 'user@gmail.com');
  assert.throws(() => supportSchema.parse({ ...ticket, email: '' }));
  assert.throws(() => supportSchema.parse({ ...ticket, email: 'not-an-email' }));
});

test('emergency request validators require accurate inputs and explicit coordinate consent', () => {
  const bloodRequest = {
    requestReferenceName: 'Patient A',
    bloodGroup: 'O+',
    componentType: 'PRBC',
    unitsRequired: 2,
    hospitalName: 'Local Hospital',
    hospitalLocation: 'Ambernath East',
    requiredAt: '2027-01-01T10:00:00.000Z',
    contactPhone: '+919876543210',
    urgency: 'URGENT',
    accuracyConfirmed: true,
  };
  assert.equal(bloodRequestSchema.parse(bloodRequest).unitsRequired, 2);
  assert.throws(() => bloodRequestSchema.parse({ ...bloodRequest, accuracyConfirmed: false }));
  assert.throws(() => bloodRequestSchema.parse({ ...bloodRequest, unitsRequired: 0 }));

  const ambulanceRequest = {
    requesterName: 'Local requester',
    contactPhone: '9876543210',
    pickupLocation: 'Station Road, Ambernath',
    emergencyType: 'MEDICAL_EMERGENCY',
  };
  assert.equal(ambulanceRequestSchema.parse(ambulanceRequest).locationConsent, false);
  assert.throws(() => ambulanceRequestSchema.parse({
    ...ambulanceRequest, pickupLatitude: 19.2, pickupLongitude: 73.2,
  }));
  assert.equal(ambulanceRequestSchema.parse({
    ...ambulanceRequest, pickupLatitude: 19.2, pickupLongitude: 73.2, locationConsent: true,
  }).locationConsent, true);
});

test('emergency admin validators accept only valid configured contacts and vehicle states', () => {
  assert.equal(emergencySettingSchema.parse({ key: 'ambulance_dispatch_phone', value: '+919876543210' }).value, '+919876543210');
  assert.throws(() => emergencySettingSchema.parse({ key: 'ambulance_dispatch_phone', value: 'emergency number' }));
  assert.equal(vehicleSchema.parse({
    category: 'BLS', vehicleRegistration: 'MH-01-AB-1234', availabilityStatus: 'AVAILABLE',
  }).availabilityStatus, 'AVAILABLE');
  assert.throws(() => vehicleSchema.parse({
    category: 'BLS', vehicleRegistration: 'MH-01-AB-1234', availabilityStatus: 'EN_ROUTE',
  }));
  assert.throws(() => inventorySchema.parse({
    partnerId: '00000000-0000-0000-0000-000000000001',
    bloodGroup: 'O+', componentType: 'PRBC', availableUnits: -1,
    expiryDate: '2027-01-01', storageFacility: 'Hospital store', status: 'AVAILABLE',
  }));
});

test('support mailer sends safe ticket receipt and status-update emails through Gmail', async () => {
  const messages = [];
  const mailer = createSupportMailer({
    gmailUser: 'support@example.com',
    gmailAppPassword: 'test only password',
    transportFactory: (options) => {
      assert.equal(options.service, 'gmail');
      assert.equal(options.auth.user, 'support@example.com');
      assert.equal(options.auth.pass, 'testonlypassword');
      return { sendMail: async (message) => messages.push(message) };
    },
  });
  const ticket = {
    name: '<Customer>',
    email: 'customer@gmail.com',
    ticket_number: 'AA-TEST12345',
    subject: 'Help & support',
    message: '<script>alert(1)</script>',
    status: 'in_progress',
  };

  await mailer(ticket, 'ticket_created');
  await mailer(ticket, 'status_update');
  assert.equal(messages.length, 2);
  assert.equal(messages[0].to, 'customer@gmail.com');
  assert.match(messages[0].subject, /received/);
  assert.match(messages[0].html, /&lt;Customer&gt;/);
  assert.doesNotMatch(messages[0].html, /<script>/);
  assert.match(messages[1].subject, /Update/);
  assert.match(messages[1].text, /in progress/);
});

test('business announcement includes active verified-email users only and keeps recipients in BCC', async () => {
  const activeIds = new Set(['active-one', 'active-two']);
  const users = [
    { id: 'active-one', email: 'one@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' },
    { id: 'active-two', email: 'two@example.com', email_confirmed_at: '2026-01-02T00:00:00Z' },
    { id: 'active-one', email: 'unconfirmed@example.com', email_confirmed_at: null },
    { id: 'inactive', email: 'inactive@example.com', email_confirmed_at: '2026-01-03T00:00:00Z' },
  ];
  const rangeCalls = [];
  const profileQuery = {
    select: (columns) => { assert.equal(columns, 'id'); return profileQuery; },
    eq: (column, value) => { assert.deepEqual([column, value], ['is_active', true]); return profileQuery; },
    range: async (start, end) => {
      rangeCalls.push([start, end]);
      return { data: [...activeIds].map((id) => ({ id })), error: null };
    },
  };
  const client = {
    from: (table) => { assert.equal(table, 'profiles'); return profileQuery; },
    auth: { admin: { listUsers: async ({ page, perPage }) => {
      assert.equal(page, 1);
      assert.equal(perPage, 1000);
      return { data: { users }, error: null };
    } } },
  };
  const messages = [];
  const mailer = createBusinessVerificationMailer({
    gmailUser: 'hello@example.com',
    gmailAppPassword: 'test-password',
    appUrl: 'https://ask-ambernath.onrender.com/',
    transportFactory: () => ({ sendMail: async (message) => { messages.push(message); return { accepted: message.bcc }; } }),
  });

  const result = await mailer(client, { name: '<Local & Lovely>', slug: 'local-lovely' });
  assert.deepEqual(result, { status: 'sent', recipients: 2, sent: 2 });
  assert.deepEqual(rangeCalls, [[0, 999]]);
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].bcc, ['one@example.com', 'two@example.com']);
  assert.equal(messages[0].to, 'hello@example.com');
  assert.match(messages[0].subject, /<Local & Lovely>/);
  assert.match(messages[0].html, /&lt;Local &amp; Lovely&gt;/);
  assert.match(messages[0].html, /https:\/\/ask-ambernath\.onrender\.com\/business\/local-lovely/);
  assert.doesNotMatch(messages[0].html, /one@example\.com|two@example\.com/);
});

test('business announcement paginates verified accounts and reports failed email batches', async () => {
  const users = Array.from({ length: 55 }, (_, index) => ({
    id: `user-${index}`,
    email: `user-${index}@example.com`,
    email_confirmed_at: '2026-01-01T00:00:00Z',
  }));
  const profileQuery = {
    select: () => profileQuery,
    eq: () => profileQuery,
    range: async (start) => ({ data: users.slice(start, start + 1000).map(({ id }) => ({ id })), error: null }),
  };
  const client = {
    from: () => profileQuery,
    auth: { admin: { listUsers: async ({ page }) => ({
      data: { users: page === 1 ? users : [] },
      error: null,
    }) } },
  };
  assert.equal((await listActiveVerifiedEmails(client)).length, 55);
  const messages = [];
  const mailer = createBusinessVerificationMailer({
    gmailUser: 'hello@example.com',
    gmailAppPassword: 'test-password',
    appUrl: 'https://ask-ambernath.onrender.com',
    transportFactory: () => ({ sendMail: async (message) => {
      messages.push(message);
      if (messages.length === 1) throw Object.assign(new Error('SMTP failed'), { code: 'SMTP_TEST_FAILURE' });
      return { accepted: message.bcc };
    } }),
  });
  const result = await mailer(client, { name: 'Local Shop', slug: 'local-shop' });
  assert.deepEqual(result, { status: 'partial', recipients: 55, sent: 5 });
  assert.deepEqual(messages.map((message) => message.bcc.length), [50, 5]);
});

test('active verified email lookup paginates both profiles and Supabase Auth users', async () => {
  const users = Array.from({ length: 1001 }, (_, index) => ({
    id: `user-${index}`,
    email: `user-${index}@example.com`,
    email_confirmed_at: '2026-01-01T00:00:00Z',
  }));
  const profilePages = [];
  const userPages = [];
  const profileQuery = {
    select: () => profileQuery,
    eq: () => profileQuery,
    range: async (start, end) => {
      profilePages.push([start, end]);
      return { data: users.slice(start, end + 1).map(({ id }) => ({ id })), error: null };
    },
  };
  const client = {
    from: () => profileQuery,
    auth: { admin: { listUsers: async ({ page, perPage }) => {
      userPages.push(page);
      return { data: { users: users.slice((page - 1) * perPage, page * perPage) }, error: null };
    } } },
  };

  const emails = await listActiveVerifiedEmails(client);
  assert.equal(emails.length, 1001);
  assert.deepEqual(profilePages, [[0, 999], [1000, 1999]]);
  assert.deepEqual(userPages, [1, 2]);
});

test('support ticket and job migration protects applicant data and exposes only active listings', () => {
  const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '202611060001_support_tickets_and_jobs.sql'), 'utf8');
  const communityJobs = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '202611090001_community_job_postings.sql'), 'utf8');
  assert.match(migration, /ticket_number text unique[\s\S]+?default \('AA-'/);
  assert.match(migration, /create table if not exists public\.job_applications/);
  assert.match(migration, /job_listings_public_active[\s\S]+?using \(is_active\)/);
  assert.match(migration, /job_applications_admin_all[\s\S]+?public\.is_platform_admin\(\)/);
  assert.match(migration, /wage_max numeric\(12,2\) not null check \(wage_max >= wage_min\)/);
  assert.match(communityJobs, /approval_status text not null default 'approved'/);
  assert.match(communityJobs, /using \(is_active and approval_status = 'approved'\)/);
  assert.match(communityJobs, /using \(owner_id = auth\.uid\(\)\)/);
});

test('emergency migration limits public stock to fresh verified lots and protects dispatch transitions', () => {
  const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '202612250003_emergency_services.sql'), 'utf8');
  assert.match(migration, /enable row level security/);
  assert.match(migration, /i\.last_verified_at >= now\(\) - interval '24 hours'/);
  assert.match(migration, /i\.expiry_date > current_date/);
  assert.match(migration, /select \* into stock from public\.blood_inventory where id=p_inventory_id for update/);
  assert.match(migration, /Only the authorized provider can confirm dispatch progress/);
  assert.match(migration, /grant execute on function public\.reserve_blood_request[\s\S]+?to service_role/);
  assert.match(migration, /revoke all on function public\.update_ambulance_request_status[\s\S]+?from public,anon,authenticated/);
  assert.match(migration, /insert into public\.emergency_notifications\(user_id,request_type,request_id,notification_type,title,message\)\s+values\(provider_user,'AMBULANCE',req\.id,'AMBULANCE_STATUS_'\|\|p_status,'Ambulance assignment update',\s*'An assigned ambulance request is now '/);
  assert.match(migration, /req\.user_id=p_actor_id and p_status='CANCELLED'[\s\S]+?req\.status in \('REQUESTED','DISPATCH_PENDING','AMBULANCE_ASSIGNED'\)/);
});

test('support ticket tracking is private and public jobs accept valid applications', async () => {
  const supportRequests = [];
  const applications = [];
  const supportEmails = [];
  const userId = '20c14d44-ea2f-4d87-a046-535ab6ff16c8';
  const jobId = '57fbd44c-7e22-4dc1-b9ce-a9854872d124';
  const jobs = [{ id: jobId, title: 'Support associate', is_active: true, approval_status: 'approved' }];
  let userRole = 'admin';
  let createdJobId = 'c0d7b213-7a2c-4ad7-9e90-bd0db4dd9981';
  const supportRequestId = 'd40e1234-b8a4-4c48-bf0f-0c1a8b8b2345';
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
    from(table) {
      const filters = [];
      let updates = null;
      const query = {
        insert(values) {
          if (table === 'support_requests') {
            supportRequests.push({
              ...values,
              id: supportRequestId,
              ticket_number: 'AA-TEST12345',
              status: 'open',
            });
          }
          if (table === 'job_applications') applications.push(values);
          if (table === 'job_listings') jobs.push({ id: createdJobId, ...values });
          return query;
        },
        update(values) { updates = values; return query; },
        select: () => query,
        eq(column, value) { filters.push([column, value]); return query; },
        order: () => query,
        limit: () => query,
        single: async () => ({ data: table === 'job_listings' ? jobs[jobs.length - 1] : { ticket_number: 'AA-TEST12345' }, error: null }),
        maybeSingle: async () => {
          if (table === 'profiles') return { data: { id: userId, full_name: 'Signed-in user', role: userRole, is_active: true }, error: null };
          if (table === 'job_listings') {
            const job = jobs.find((item) => item.id === filters.find(([column]) => column === 'id')?.[1]);
            if (job && updates) Object.assign(job, updates);
            return { data: job && (updates || (job.is_active && job.approval_status === 'approved')) ? job : null, error: null };
          }
          if (table === 'support_requests') {
            const request = supportRequests.find((item) => item.id === filters.find(([column]) => column === 'id')?.[1]);
            if (!request) return { data: null, error: null };
            if (updates) Object.assign(request, updates);
            return { data: { ...request }, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve, reject) {
          let data = [];
          if (table === 'support_requests') {
            const userFilter = filters.find(([column]) => column === 'user_id');
            data = supportRequests.filter((request) => userFilter && request.user_id === userFilter[1]);
          } else if (table === 'job_listings') {
            data = jobs.filter((job) => filters.every(([column, value]) => job[column] === value));
          }
          return Promise.resolve({ data, error: null, count: data.length }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const app = createApp({
    environment: 'test',
    clientOrigins: [],
    databaseConfigured: true,
    supabaseClient: client,
    supportMailer: async (ticket, notificationType) => supportEmails.push({ ticket, notificationType }),
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const root = `http://127.0.0.1:${server.address().port}/api`;
    const submitted = await fetch(`${root}/support`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Guest user', phone: '9876543210', email: 'guest@gmail.com', subject: 'Need local help', message: 'Please help me find a nearby service.' }),
    });
    assert.equal(submitted.status, 201);
    const submission = await submitted.json();
    assert.equal(submission.ticketNumber, 'AA-TEST12345');
    assert.equal(submission.emailNotification, 'sent');
    assert.equal(supportEmails[0].ticket.email, 'guest@gmail.com');
    assert.equal(supportEmails[0].notificationType, 'ticket_created');

    const updated = await fetch(`${root}/admin/support/${supportRequestId}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer test-session-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    const updatedBody = await updated.json();
    assert.equal(updated.status, 200, JSON.stringify(updatedBody));
    assert.equal(updatedBody.emailNotification, 'sent');
    assert.equal(supportEmails[1].notificationType, 'status_update');
    assert.equal(supportEmails[1].ticket.status, 'in_progress');

    const unchanged = await fetch(`${root}/admin/support/${supportRequestId}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer test-session-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    assert.equal(unchanged.status, 200);
    assert.equal((await unchanged.json()).emailNotification, 'not_needed');
    assert.equal(supportEmails.length, 2);

    supportRequests.push({ user_id: userId, ticket_number: 'AA-OWNED1234', subject: 'My request', status: 'open' });
    supportRequests.push({ user_id: 'another-user', ticket_number: 'AA-OTHER1234', subject: 'Private request', status: 'open' });
    const tickets = await fetch(`${root}/support/mine`, { headers: { Authorization: 'Bearer test-token' } });
    assert.equal(tickets.status, 200);
    const ticketNumbers = (await tickets.json()).requests.map((request) => request.ticket_number);
    assert.deepEqual(ticketNumbers, ['AA-OWNED1234']);

    const publicJobs = await fetch(`${root}/jobs`);
    assert.deepEqual((await publicJobs.json()).jobs, jobs);

    userRole = 'customer';
    const jobDraft = await fetch(`${root}/jobs`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Weekend shop helper',
        description: 'Help customers and keep the shop organized during busy weekends.',
        location: 'Ambernath East',
        employmentType: 'part_time',
        wageMin: 500,
        wageMax: 700,
        wagePeriod: 'day',
        requirements: 'Weekend availability',
      }),
    });
    assert.equal(jobDraft.status, 201);
    const draft = (await jobDraft.json()).job;
    assert.equal(draft.owner_id, userId);
    assert.equal(draft.approval_status, 'pending');
    assert.equal(draft.is_active, false);

    const myJobs = await fetch(`${root}/jobs/mine`, { headers: { Authorization: 'Bearer test-token' } });
    assert.equal(myJobs.status, 200);
    assert.deepEqual((await myJobs.json()).jobs, [draft]);

    const publicJobsAfterDraft = await fetch(`${root}/jobs`);
    assert.deepEqual((await publicJobsAfterDraft.json()).jobs, jobs.slice(0, 1));

    userRole = 'admin';
    const approval = await fetch(`${root}/admin/jobs/${createdJobId}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ approvalStatus: 'approved' }),
    });
    assert.equal(approval.status, 200);
    assert.equal((await approval.json()).job.approval_status, 'approved');
    const publicJobsAfterApproval = await fetch(`${root}/jobs`);
    assert.deepEqual((await publicJobsAfterApproval.json()).jobs, jobs);

    const application = await fetch(`${root}/jobs/applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId, name: 'Candidate', phone: '9876543210', message: 'I would like to apply.' }),
    });
    assert.equal(application.status, 201);
    assert.equal(applications.length, 1);
    assert.equal(applications[0].job_id, jobId);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('business onboarding looks up the selected active category by its UUID', async () => {
  const expectedId = '1fd49958-bfa1-4b76-bda4-6ad3a8e29192';
  const filters = [];
  const query = {
    select: (columns) => { assert.equal(columns, 'id'); return query; },
    eq: (column, value) => { filters.push([column, value]); return query; },
    maybeSingle: async () => ({ data: { id: expectedId }, error: null }),
  };
  const client = { from: (table) => { assert.equal(table, 'categories'); return query; } };

  assert.deepEqual(await activeCategoryById(client, expectedId), { id: expectedId });
  assert.deepEqual(filters, [['id', expectedId], ['is_active', true]]);
});

test('verifying a business publishes it and other verification outcomes keep it offline', () => {
  assert.deepEqual(businessVerificationUpdate('verified'), {
    verification_status: 'verified',
    approval_notes: null,
    online: true,
  });
  assert.deepEqual(businessVerificationUpdate('rejected', 'Missing documents'), {
    verification_status: 'rejected',
    approval_notes: 'Missing documents',
    online: false,
  });
  assert.deepEqual(businessVerificationUpdate('pending', ''), {
    verification_status: 'pending',
    approval_notes: null,
    online: false,
  });
});

test('business verification announcement is sent only when status first becomes verified', async () => {
  const business = {
    id: '57fbd44c-7e22-4dc1-b9ce-a9854872d124',
    owner_id: 'owner-id',
    name: 'Local Shop',
    slug: 'local-shop',
    verification_status: 'pending',
    online: false,
  };
  const notifications = [];
  const audits = [];
  const announcements = [];
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'admin-id' } }, error: null }) },
    from(table) {
      let updates = null;
      const query = {
        select: () => query,
        eq: () => query,
        update(values) { updates = values; return query; },
        insert(values) {
          if (table === 'notifications') notifications.push(values);
          if (table === 'admin_activity') audits.push(values);
          return query;
        },
        maybeSingle: async () => {
          if (table === 'profiles') return { data: { id: 'admin-id', full_name: 'Admin', role: 'admin', is_active: true }, error: null };
          if (table === 'businesses') {
            if (updates) Object.assign(business, updates);
            return { data: { ...business }, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve, reject) {
          return Promise.resolve({ error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const app = createApp({
    environment: 'test',
    clientOrigins: [],
    databaseConfigured: true,
    supabaseClient: client,
    businessVerificationMailer: async (_supabase, listing) => {
      announcements.push(listing.id);
      return { status: 'sent', recipients: 2, sent: 2 };
    },
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const endpoint = `http://127.0.0.1:${server.address().port}/api/admin/businesses/${business.id}/verification`;
    const approve = () => fetch(endpoint, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ verificationStatus: 'verified' }),
    });
    const first = await approve();
    assert.equal(first.status, 200);
    assert.deepEqual((await first.json()).announcementEmail, { status: 'sent', recipients: 2, sent: 2 });
    const repeated = await approve();
    assert.equal(repeated.status, 200);
    assert.deepEqual((await repeated.json()).announcementEmail, { status: 'not_sent', recipients: 0, sent: 0 });
    assert.deepEqual(announcements, [business.id]);
    assert.equal(notifications.length, 2);
    assert.equal(audits.length, 2);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('checkout fee settings expose the database-configured fees accurately', async () => {
  const query = {
    select: (columns) => { assert.equal(columns, 'key,value'); return query; },
    in: async (column, keys) => {
      assert.equal(column, 'key');
      assert.deepEqual(keys, ['platform_fee', 'delivery_fee']);
      return { data: [{ key: 'platform_fee', value: 25 }, { key: 'delivery_fee', value: '10.5' }], error: null };
    },
  };
  const client = { from: (table) => { assert.equal(table, 'app_settings'); return query; } };

  assert.deepEqual(await getCheckoutFees(client), { platformFee: 25, deliveryFee: 10.5 });
});

test('order request accepts only safe line items and strips client totals', () => {
  const input = {
    businessId: '1fd49958-bfa1-4b76-bda4-6ad3a8e29192',
    items: [{ serviceId: '20c14d44-ea2f-4d87-a046-535ab6ff16c8', quantity: 2 }],
    deliveryAddress: { address_line_1: 'Station Road', area: 'Ambernath East' },
    paymentMethod: 'cash_on_service',
    idempotencyKey: 'e6177141-86a9-493c-9cb6-0887cc3cfa37',
    subtotal: 0,
    total: 0,
  };
  const parsed = orderSchema.parse(input);
  assert.equal(parsed.items[0].quantity, 2);
  assert.equal('total' in parsed, false);
  assert.throws(() => orderSchema.parse({ ...input, items: [{ ...input.items[0], quantity: 100 }] }));
  assert.throws(() => orderSchema.parse({ ...input, paymentMethod: 'paid_online' }));
  assert.throws(() => orderSchema.parse({ ...input, deliveryAddress: {} }));
});

test('order transitions enforce customer cancellation and owner workflow', () => {
  assert.equal(canTransition('customer', 'Pending', 'Cancelled'), true);
  assert.equal(canTransition('customer', 'Accepted', 'Cancelled'), false);
  assert.equal(canTransition('customer', 'Pending', 'Accepted'), false);
  assert.equal(canTransition('business_owner', 'Pending', 'Accepted'), true);
  assert.equal(canTransition('business_owner', 'Pending', 'Cancelled'), false);
  assert.equal(canTransition('business_owner', 'Completed', 'Preparing'), false);
  assert.equal(canTransition('admin', 'Completed', 'Pending'), false);
});

test('role guard rejects a customer from admin routes', () => {
  let receivedError;
  requireRole('admin', 'super_admin')({ user: { id: 'customer-id', role: 'customer' } }, {}, (error) => { receivedError = error; });
  assert.equal(receivedError.status, 403);
  assert.equal(receivedError.code, 'FORBIDDEN');
});

test('account deletion uses the authenticated identity and requires the exact confirmation', async () => {
  const calls = { prepare: [], deleteUser: [] };
  const client = {
    auth: {
      getUser: async (token) => ({
        data: { user: token === 'valid-token' ? { id: 'authenticated-user-id', email: 'user@example.com' } : null },
        error: token === 'valid-token' ? null : new Error('invalid token'),
      }),
      admin: {
        deleteUser: async (userId) => {
          calls.deleteUser.push(userId);
          return { error: null };
        },
      },
    },
    from: (table) => {
      assert.equal(table, 'profiles');
      const query = {
        select: () => query,
        eq: (column, value) => {
          assert.equal(column, 'id');
          assert.equal(value, 'authenticated-user-id');
          return query;
        },
        maybeSingle: async () => ({
          data: { id: 'authenticated-user-id', full_name: 'Account holder', phone: null, role: 'customer', is_active: true, avatar_url: null },
          error: null,
        }),
      };
      return query;
    },
    rpc: async (name, params) => {
      calls.prepare.push({ name, params });
      return { data: [], error: null };
    },
  };
  const app = createApp({ environment: 'test', clientOrigins: [], databaseConfigured: true, supabaseClient: client });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const endpoint = `http://127.0.0.1:${server.address().port}/api/user/delete-account`;
    const unauthenticated = await fetch(endpoint, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE' }),
    });
    assert.equal(unauthenticated.status, 401);

    const unexpectedId = await fetch(endpoint, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer valid-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE', userId: 'someone-else' }),
    });
    assert.equal(unexpectedId.status, 400);
    assert.deepEqual(calls.prepare, []);

    const deleted = await fetch(endpoint, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer valid-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE' }),
    });
    assert.equal(deleted.status, 204);
    assert.deepEqual(calls.prepare, [{
      name: 'prepare_account_deletion',
      params: { p_user_id: 'authenticated-user-id' },
    }]);
    assert.deepEqual(calls.deleteUser, ['authenticated-user-id']);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('account deletion blocks owners with pending orders before deleting auth credentials', async () => {
  const calls = { deleteUser: [] };
  const client = {
    auth: {
      getUser: async (token) => ({
        data: { user: token === 'valid-token' ? { id: 'owner-id' } : null },
        error: token === 'valid-token' ? null : new Error('invalid token'),
      }),
      admin: {
        deleteUser: async (userId) => {
          calls.deleteUser.push(userId);
          return { error: null };
        },
      },
    },
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({
          data: { id: 'owner-id', full_name: 'Business owner', phone: null, role: 'business_owner', is_active: true, avatar_url: null },
          error: null,
        }),
      };
      return query;
    },
    rpc: async () => ({ data: null, error: { message: 'ACCOUNT_HAS_OPEN_BUSINESS_ORDERS' } }),
  };
  const app = createApp({ environment: 'test', clientOrigins: [], databaseConfigured: true, supabaseClient: client });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/user/delete-account`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer valid-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE' }),
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error.code, 'ACCOUNT_HAS_OPEN_BUSINESS_ORDERS');
    assert.deepEqual(calls.deleteUser, []);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('account deletion takes a business owner offline and removes owned storage before deleting credentials', async () => {
  const businessId = '57fbd44c-7e22-4dc1-b9ce-a9854872d124';
  const calls = { storage: [], cleanup: [], deleteUser: [] };
  const client = {
    auth: {
      getUser: async (token) => ({
        data: { user: token === 'valid-token' ? { id: 'owner-id' } : null },
        error: token === 'valid-token' ? null : new Error('invalid token'),
      }),
      admin: {
        deleteUser: async (userId) => {
          calls.deleteUser.push(userId);
          return { error: null };
        },
      },
    },
    storage: {
      from: (bucket) => ({
        list: async (prefix) => {
          calls.storage.push({ bucket, prefix });
          return { data: [], error: null };
        },
      }),
    },
    from: (table) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({
          data: { id: 'owner-id', full_name: 'Business owner', phone: null, role: 'business_owner', is_active: true, avatar_url: null },
          error: null,
        }),
        delete: () => query,
        in: async (column, values) => {
          calls.cleanup.push({ table, column, values });
          return { error: null };
        },
      };
      return query;
    },
    rpc: async (name, params) => {
      assert.equal(name, 'prepare_account_deletion');
      assert.deepEqual(params, { p_user_id: 'owner-id' });
      return { data: [{ business_id: businessId }], error: null };
    },
  };
  const app = createApp({ environment: 'test', clientOrigins: [], databaseConfigured: true, supabaseClient: client });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/user/delete-account`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer valid-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE' }),
    });
    assert.equal(response.status, 204, await response.text());
    assert.deepEqual(calls.storage, [
      { bucket: 'business-media', prefix: businessId },
      { bucket: 'verification-documents', prefix: businessId },
    ]);
    assert.deepEqual(calls.cleanup, [
      { table: 'business_documents', column: 'business_id', values: [businessId] },
      { table: 'favorites', column: 'business_id', values: [businessId] },
    ]);
    assert.deepEqual(calls.deleteUser, ['owner-id']);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('order access checks customer and business ownership before a status mutation', () => {
  const order = { customer_id: 'customer-id', businesses: { owner_id: 'owner-id' } };
  assert.equal(canAccessOrder('customer', 'customer-id', order), true);
  assert.equal(canAccessOrder('customer', 'other-customer', order), false);
  assert.equal(canAccessOrder('business_owner', 'owner-id', order), true);
  assert.equal(canAccessOrder('business_owner', 'other-owner', order), false);
  assert.equal(canAccessOrder('admin', 'admin-id', order), true);
});

test('order database rows are mapped without trusting client-shaped totals', () => {
  const order = mapOrder({
    order_number: 'AMB-123',
    status: 'Pending',
    subtotal: '100.00',
    delivery_fee: '0',
    platform_fee: '0',
    discount: '0',
    total: '100',
    order_items: [{ id: 'line', item_name: 'Water can', unit_price: '50', quantity: 2, line_total: '100' }],
  });
  assert.equal(order.total, 100);
  assert.equal(order.items[0].unitPrice, 50);
});

test('created order RPC row arrays preserve the order ID in the API response', () => {
  const order = mapCreatedOrder([{
    id: 'e6177141-86a9-493c-9cb6-0887cc3cfa37',
    order_number: 'AMB-123',
    status: 'Pending',
    subtotal: '100.00',
    delivery_fee: '0',
    platform_fee: '0',
    discount: '0',
    total: '100',
  }]);
  assert.equal(order.id, 'e6177141-86a9-493c-9cb6-0887cc3cfa37');
  assert.equal(order.orderNumber, 'AMB-123');
  assert.throws(() => mapCreatedOrder([]), /exactly one valid order/);
  assert.throws(() => mapCreatedOrder([{ order_number: 'AMB-123' }]), /exactly one valid order/);
});

test('order transaction derives subtotal from current database service prices', () => {
  const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '202610090001_initial_marketplace.sql'), 'utf8');
  assert.match(migration, /subtotal_amount := subtotal_amount \+ service_row\.price \* item_record\.quantity/);
  assert.match(migration, /insert into public\.order_items[\s\S]+?service_row\.price, item_record\.quantity, service_row\.price \* item_record\.quantity/);
  assert.doesNotMatch(migration.match(/create or replace function public\.create_order\([\s\S]*?\)\s*returns setof public\.orders/)[0], /p_(?:subtotal|total|unit_price)/i);
});

test('account deletion migration cascades customer data and detaches archived businesses', () => {
  const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '202610240001_account_deletion.sql'), 'utf8');
  assert.match(migration, /businesses_owner_id_fkey[\s\S]+?on delete set null/i);
  assert.match(migration, /orders_customer_id_fkey[\s\S]+?on delete cascade/i);
  assert.match(migration, /reviews_order_id_fkey[\s\S]+?on delete cascade/i);
  assert.match(migration, /reviews_customer_id_fkey[\s\S]+?on delete cascade/i);
  assert.match(migration, /orders\.status not in \('Completed', 'Rejected', 'Cancelled'\)/);
  assert.match(migration, /orders\.payment_status = 'pending'/);
  assert.match(migration, /set is_active = false, online = false/);
  assert.match(migration, /message = '\[Message removed after account deletion\]'/);
  assert.match(migration, /revoke all on function public\.prepare_account_deletion\(uuid\) from public, anon, authenticated/i);
});

test('production startup refuses missing privileged Supabase configuration', () => {
  const previous = Object.fromEntries(['NODE_ENV', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'APP_URL', 'CLIENT_ORIGIN'].map((key) => [key, process.env[key]]));
  try {
    process.env.NODE_ENV = 'production';
    for (const key of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'APP_URL', 'CLIENT_ORIGIN']) delete process.env[key];
    assert.throws(() => validateEnvironment(), /Missing required production environment variables/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('sitemap reports a configuration error instead of crashing without Supabase', async () => {
  const app = createApp({
    environment: 'test',
    appUrl: 'https://ask-ambernath.example',
    clientOrigins: [],
    databaseConfigured: false,
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/sitemap.xml`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: { code: 'DATABASE_NOT_CONFIGURED', message: 'Marketplace services are not configured yet' },
    });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
