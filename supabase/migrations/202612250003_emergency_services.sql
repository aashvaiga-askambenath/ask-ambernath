create table if not exists public.blood_bank_partners (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  partner_type text not null default 'BLOOD_BANK'
    check (partner_type in ('BLOOD_BANK','HOSPITAL','CLINIC')),
  authorized_user_id uuid references public.profiles(id) on delete set null,
  contact_name text not null default '',
  contact_phone text not null,
  address text not null,
  service_area text not null default 'Ambernath',
  verification_status text not null default 'PENDING'
    check (verification_status in ('PENDING','VERIFIED','REJECTED','SUSPENDED')),
  is_active boolean not null default false,
  admin_notes text not null default '',
  verified_by uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not is_active or verification_status='VERIFIED')
);

create table if not exists public.blood_inventory (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.blood_bank_partners(id) on delete restrict,
  blood_group text not null check (blood_group in ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
  component_type text not null check (component_type in ('WHOLE_BLOOD','PRBC','PLATELETS','FFP','OTHER')),
  component_label text not null default '',
  available_units integer not null check (available_units >= 0),
  reserved_units integer not null default 0 check (reserved_units >= 0 and reserved_units <= available_units),
  expiry_date date not null,
  collected_at timestamptz,
  storage_facility text not null,
  last_verified_at timestamptz not null,
  status text not null default 'AVAILABLE'
    check (status in ('AVAILABLE','LOW_STOCK','OUT_OF_STOCK','EXPIRED','RESERVED','QUARANTINED')),
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.blood_inventory_transactions (
  id uuid primary key default gen_random_uuid(),
  inventory_id uuid not null references public.blood_inventory(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('STOCK_ADDED','STOCK_ADJUSTED','RECORD_UPDATED','RESERVED','RELEASED','FULFILLED','QUARANTINED','EXPIRED')),
  units integer not null check (units >= 0),
  available_before integer not null check (available_before >= 0),
  available_after integer not null check (available_after >= 0),
  reserved_before integer not null check (reserved_before >= 0),
  reserved_after integer not null check (reserved_after >= 0),
  blood_request_id uuid,
  note text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.blood_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete restrict,
  partner_id uuid references public.blood_bank_partners(id) on delete set null,
  inventory_id uuid references public.blood_inventory(id) on delete set null,
  request_reference_name text not null,
  blood_group text not null check (blood_group in ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
  component_type text not null check (component_type in ('WHOLE_BLOOD','PRBC','PLATELETS','FFP','OTHER')),
  units_required integer not null check (units_required between 1 and 20),
  hospital_name text not null,
  hospital_location text not null,
  required_at timestamptz not null,
  contact_phone text not null,
  alternate_phone text not null default '',
  urgency text not null check (urgency in ('CRITICAL','URGENT','NORMAL')),
  additional_information text not null default '',
  accuracy_confirmed boolean not null default false check (accuracy_confirmed),
  status text not null default 'REQUESTED'
    check (status in ('REQUESTED','UNDER_REVIEW','AVAILABILITY_CONFIRMED','RESERVED','READY_FOR_COLLECTION','FULFILLED','REJECTED','CANCELLED','EXPIRED')),
  rejection_reason text not null default '',
  reserved_units integer not null default 0 check (reserved_units >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.blood_inventory_transactions
  add constraint blood_inventory_transactions_request_fk
  foreign key (blood_request_id) references public.blood_requests(id) on delete set null;

create table if not exists public.blood_request_status_history (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.blood_requests(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  old_status text,
  new_status text not null,
  note text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.ambulance_providers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  authorized_user_id uuid references public.profiles(id) on delete set null,
  contact_phone text not null,
  service_area text not null default 'Ambernath',
  verification_status text not null default 'PENDING'
    check (verification_status in ('PENDING','VERIFIED','REJECTED','SUSPENDED')),
  is_active boolean not null default false,
  admin_notes text not null default '',
  verified_by uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not is_active or verification_status='VERIFIED')
);

create table if not exists public.ambulance_vehicles (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.ambulance_providers(id) on delete cascade,
  category text not null check (category in ('BLS','ALS','PATIENT_TRANSPORT','OTHER')),
  category_label text not null default '',
  vehicle_registration text not null,
  availability_status text not null default 'UNAVAILABLE'
    check (availability_status in ('AVAILABLE','BUSY','UNAVAILABLE','MAINTENANCE')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (vehicle_registration)
);

create table if not exists public.ambulance_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete restrict,
  assigned_provider_id uuid references public.ambulance_providers(id) on delete set null,
  assigned_vehicle_id uuid references public.ambulance_vehicles(id) on delete set null,
  requester_name text not null,
  contact_phone text not null,
  pickup_location text not null,
  pickup_latitude double precision,
  pickup_longitude double precision,
  location_consent boolean not null default false,
  destination_hospital text not null default '',
  emergency_type text not null
    check (emergency_type in ('MEDICAL_EMERGENCY','ACCIDENT','PATIENT_TRANSFER','HOSPITAL_TRANSFER','OTHER')),
  requested_category text not null default 'ANY'
    check (requested_category in ('ANY','BLS','ALS','PATIENT_TRANSPORT','OTHER')),
  number_of_patients integer not null default 1 check (number_of_patients between 1 and 10),
  additional_instructions text not null default '',
  status text not null default 'REQUESTED'
    check (status in ('REQUESTED','DISPATCH_PENDING','ACCEPTED','AMBULANCE_ASSIGNED','EN_ROUTE','ARRIVED','PATIENT_PICKED_UP','COMPLETED','CANCELLED','REJECTED')),
  estimated_arrival_at timestamptz,
  rejection_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((pickup_latitude is null and pickup_longitude is null) or
    (pickup_latitude between -90 and 90 and pickup_longitude between -180 and 180 and location_consent))
);

create table if not exists public.ambulance_assignments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.ambulance_requests(id) on delete cascade,
  provider_id uuid not null references public.ambulance_providers(id) on delete restrict,
  vehicle_id uuid not null references public.ambulance_vehicles(id) on delete restrict,
  assigned_by uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'AWAITING_PROVIDER'
    check (status in ('AWAITING_PROVIDER','ACCEPTED','EN_ROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','REJECTED')),
  assigned_at timestamptz not null default now(),
  accepted_at timestamptz,
  completed_at timestamptz
);

alter table public.ambulance_requests
  add column if not exists assignment_id uuid references public.ambulance_assignments(id) on delete set null;

create table if not exists public.ambulance_status_history (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.ambulance_requests(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  old_status text,
  new_status text not null,
  note text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.emergency_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_type text not null check (request_type in ('BLOOD','AMBULANCE')),
  request_id uuid not null,
  notification_type text not null,
  title text not null,
  message text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.emergency_service_settings (
  key text primary key,
  value text not null default '',
  is_public boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists blood_partners_public_idx on public.blood_bank_partners(verification_status,is_active);
create index if not exists blood_partners_user_idx on public.blood_bank_partners(authorized_user_id);
create unique index if not exists blood_partner_authorized_user_unique
  on public.blood_bank_partners(authorized_user_id) where authorized_user_id is not null;
create index if not exists blood_inventory_available_idx on public.blood_inventory(blood_group,component_type,expiry_date,last_verified_at);
create index if not exists blood_inventory_partner_idx on public.blood_inventory(partner_id,created_at desc);
create index if not exists blood_transactions_inventory_idx on public.blood_inventory_transactions(inventory_id,created_at desc);
create index if not exists blood_requests_owner_idx on public.blood_requests(user_id,created_at desc);
create index if not exists blood_requests_status_idx on public.blood_requests(status,created_at desc);
create index if not exists blood_history_request_idx on public.blood_request_status_history(request_id,created_at);
create index if not exists ambulance_providers_public_idx on public.ambulance_providers(verification_status,is_active);
create unique index if not exists ambulance_provider_authorized_user_unique
  on public.ambulance_providers(authorized_user_id) where authorized_user_id is not null;
create index if not exists ambulance_vehicles_provider_availability_idx on public.ambulance_vehicles(provider_id,availability_status,is_active);
create index if not exists ambulance_requests_owner_idx on public.ambulance_requests(user_id,created_at desc);
create index if not exists ambulance_requests_status_idx on public.ambulance_requests(status,created_at desc);
create index if not exists ambulance_requests_provider_idx on public.ambulance_requests(assigned_provider_id,status);
create unique index if not exists ambulance_one_active_assignment_per_vehicle_idx
  on public.ambulance_assignments(vehicle_id)
  where status in ('AWAITING_PROVIDER','ACCEPTED','EN_ROUTE','ARRIVED','PICKED_UP');
create index if not exists ambulance_history_request_idx on public.ambulance_status_history(request_id,created_at);
create index if not exists emergency_notifications_user_idx on public.emergency_notifications(user_id,created_at desc);

create or replace function public.set_emergency_updated_at()
returns trigger language plpgsql set search_path=public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare table_name text;
begin
  foreach table_name in array array['blood_bank_partners','blood_inventory','blood_requests','ambulance_providers','ambulance_vehicles','ambulance_requests'] loop
    execute format('drop trigger if exists %I on public.%I', table_name || '_updated_at', table_name);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_emergency_updated_at()', table_name || '_updated_at', table_name);
  end loop;
end;
$$;

create or replace view public.public_blood_availability as
select
  i.blood_group,
  i.component_type,
  coalesce(sum(i.available_units - i.reserved_units),0)::integer as available_units,
  max(i.last_verified_at) as last_inventory_update,
  count(distinct i.partner_id)::integer as verified_partner_count
from public.blood_inventory i
join public.blood_bank_partners p on p.id=i.partner_id
where p.is_active
  and p.verification_status='VERIFIED'
  and i.status in ('AVAILABLE','LOW_STOCK','RESERVED')
  and i.expiry_date > current_date
  and i.last_verified_at >= now() - interval '24 hours'
  and i.available_units > i.reserved_units
group by i.blood_group,i.component_type;

create or replace view public.public_verified_blood_partners as
select id,name,contact_phone,address,service_area,partner_type
from public.blood_bank_partners
where is_active and verification_status='VERIFIED';

create or replace function public.reserve_blood_request(
  p_actor_id uuid, p_request_id uuid, p_inventory_id uuid
)
returns public.blood_requests language plpgsql security definer set search_path=public
as $$
declare
  req public.blood_requests%rowtype;
  stock public.blood_inventory%rowtype;
  actor_role text;
  partner_user uuid;
begin
  select role into actor_role from public.profiles where id=p_actor_id and is_active;
  if actor_role is null then raise exception using errcode='42501',message='An active account is required'; end if;
  if actor_role not in ('admin','super_admin') then
    if not exists(select 1 from public.blood_inventory i join public.blood_bank_partners p on p.id=i.partner_id
      where i.id=p_inventory_id and p.authorized_user_id=p_actor_id and p.is_active and p.verification_status='VERIFIED') then
      raise exception using errcode='42501',message='Only an administrator or authorized verified blood bank can reserve inventory';
    end if;
  end if;
  select * into req from public.blood_requests where id=p_request_id for update;
  if not found then raise exception using errcode='P0002',message='Blood request not found'; end if;
  if req.status <> 'AVAILABILITY_CONFIRMED' or req.reserved_units <> 0 then
    raise exception using errcode='23514',message='Blood request is not ready to reserve';
  end if;
  select * into stock from public.blood_inventory where id=p_inventory_id for update;
  if not found then raise exception using errcode='P0002',message='Inventory record not found'; end if;
  if stock.blood_group<>req.blood_group or stock.component_type<>req.component_type then
    raise exception using errcode='23514',message='Inventory does not match the requested blood group and component';
  end if;
  if stock.expiry_date<=current_date or stock.last_verified_at<now()-interval '24 hours'
    or stock.status not in ('AVAILABLE','LOW_STOCK','RESERVED')
    or stock.available_units-stock.reserved_units<req.units_required then
    raise exception using errcode='23514',message='Verified unexpired stock is not sufficient';
  end if;
  update public.blood_inventory set reserved_units=reserved_units+req.units_required,
    status=case when available_units-reserved_units-req.units_required=0 then 'RESERVED' else status end,
    updated_by=p_actor_id
  where id=stock.id;
  update public.blood_requests set status='RESERVED',partner_id=stock.partner_id,inventory_id=stock.id,
    reserved_units=units_required where id=req.id returning * into req;
  insert into public.blood_inventory_transactions(inventory_id,actor_id,action,units,available_before,available_after,reserved_before,reserved_after,blood_request_id,note)
  values(stock.id,p_actor_id,'RESERVED',req.units_required,stock.available_units,stock.available_units,
    stock.reserved_units,stock.reserved_units+req.units_required,req.id,'Reserved for an approved blood request');
  insert into public.blood_request_status_history(request_id,actor_id,old_status,new_status,note)
  values(req.id,p_actor_id,'AVAILABILITY_CONFIRMED','RESERVED','Blood units reserved at verified partner');
  insert into public.emergency_notifications(user_id,request_type,request_id,notification_type,title,message)
  values(req.user_id,'BLOOD',req.id,'BLOOD_RESERVED','Blood units reserved','A verified partner reserved units for your request. Please await collection instructions.');
  select authorized_user_id into partner_user from public.blood_bank_partners where id=stock.partner_id;
  if partner_user is not null and partner_user<>p_actor_id then
    insert into public.emergency_notifications(user_id,request_type,request_id,notification_type,title,message)
    values(partner_user,'BLOOD',req.id,'BLOOD_REQUEST_ASSIGNED','New blood request assignment','A blood request was assigned to your verified facility. Review it in your partner panel.');
  end if;
  return req;
end;
$$;

create or replace function public.create_blood_request(
  p_actor_id uuid,p_reference_name text,p_blood_group text,p_component_type text,
  p_units integer,p_hospital_name text,p_hospital_location text,p_required_at timestamptz,
  p_contact_phone text,p_alternate_phone text,p_urgency text,p_information text
)
returns public.blood_requests language plpgsql security definer set search_path=public
as $$
declare req public.blood_requests%rowtype;
begin
  if not exists(select 1 from public.profiles where id=p_actor_id and is_active) then
    raise exception using errcode='42501',message='An active signed-in account is required';
  end if;
  insert into public.blood_requests(user_id,request_reference_name,blood_group,component_type,units_required,
    hospital_name,hospital_location,required_at,contact_phone,alternate_phone,urgency,additional_information,accuracy_confirmed)
  values(p_actor_id,left(trim(p_reference_name),100),p_blood_group,p_component_type,p_units,
    left(trim(p_hospital_name),160),left(trim(p_hospital_location),300),p_required_at,
    trim(p_contact_phone),left(trim(coalesce(p_alternate_phone,'')),18),p_urgency,left(trim(coalesce(p_information,'')),1000),true)
  returning * into req;
  insert into public.blood_request_status_history(request_id,actor_id,old_status,new_status,note)
  values(req.id,p_actor_id,null,'REQUESTED','Request submitted by the requester');
  insert into public.emergency_notifications(user_id,request_type,request_id,notification_type,title,message)
  select id,'BLOOD',req.id,'BLOOD_REQUEST_CREATED','New blood request','A new blood request needs administrator review.'
  from public.profiles where role in ('admin','super_admin') and is_active;
  return req;
end;
$$;

create or replace function public.save_blood_inventory(
  p_actor_id uuid,p_inventory_id uuid,p_partner_id uuid,p_blood_group text,
  p_component_type text,p_component_label text,p_available_units integer,
  p_expiry_date date,p_collected_at timestamptz,p_storage_facility text,
  p_status text,p_note text default ''
)
returns public.blood_inventory language plpgsql security definer set search_path=public
as $$
declare
  stock public.blood_inventory%rowtype;
  actor_role text;
  units_delta integer;
  old_status text;
begin
  select role into actor_role from public.profiles where id=p_actor_id and is_active;
  if actor_role is null then raise exception using errcode='42501',message='An active account is required'; end if;
  if actor_role not in ('admin','super_admin') then
    if not exists(select 1 from public.blood_bank_partners p where p.id=p_partner_id
      and p.authorized_user_id=p_actor_id and p.is_active and p.verification_status='VERIFIED') then
      raise exception using errcode='42501',message='Only an administrator or the assigned verified blood partner can manage this inventory';
    end if;
  end if;
  if p_available_units<0 or p_expiry_date is null or char_length(trim(p_storage_facility))<2 then
    raise exception using errcode='22023',message='Invalid inventory values';
  end if;
  if p_status not in ('AVAILABLE','LOW_STOCK','QUARANTINED') then
    raise exception using errcode='22023',message='Invalid inventory status';
  end if;
  if not exists(select 1 from public.blood_bank_partners where id=p_partner_id and is_active and verification_status='VERIFIED') then
    raise exception using errcode='23514',message='Inventory can only be recorded for an active, verified partner';
  end if;
  if p_inventory_id is null then
    insert into public.blood_inventory(partner_id,blood_group,component_type,component_label,available_units,
      expiry_date,collected_at,storage_facility,last_verified_at,status,updated_by)
    values(p_partner_id,p_blood_group,p_component_type,left(trim(p_component_label),100),p_available_units,
      p_expiry_date,p_collected_at,left(trim(p_storage_facility),200),now(),
      case when p_available_units=0 then 'OUT_OF_STOCK' else p_status end,p_actor_id)
    returning * into stock;
    units_delta := p_available_units;
  else
    select * into stock from public.blood_inventory where id=p_inventory_id for update;
    if not found then raise exception using errcode='P0002',message='Inventory record not found'; end if;
    if stock.partner_id<>p_partner_id then raise exception using errcode='23514',message='Inventory partner cannot be changed'; end if;
    if p_available_units<stock.reserved_units then
      raise exception using errcode='23514',message='Inventory cannot be reduced below its reserved units';
    end if;
    if p_status='QUARANTINED' and stock.reserved_units>0 then
      raise exception using errcode='23514',message='Resolve active reservations before quarantining this lot';
    end if;
    units_delta := p_available_units-stock.available_units;
    old_status := stock.status;
    update public.blood_inventory set blood_group=p_blood_group,component_type=p_component_type,
      component_label=left(trim(p_component_label),100),available_units=p_available_units,
      expiry_date=p_expiry_date,collected_at=p_collected_at,storage_facility=left(trim(p_storage_facility),200),
      last_verified_at=now(),status=case when p_available_units=0 then 'OUT_OF_STOCK' else p_status end,
      updated_by=p_actor_id where id=p_inventory_id returning * into stock;
  end if;
  if units_delta<>0 or p_inventory_id is not null then
    insert into public.blood_inventory_transactions(inventory_id,actor_id,action,units,available_before,
      available_after,reserved_before,reserved_after,note)
    values(stock.id,p_actor_id,case when p_status='QUARANTINED' and old_status is distinct from 'QUARANTINED' then 'QUARANTINED'
      when p_inventory_id is null then 'STOCK_ADDED'
      when units_delta<>0 then 'STOCK_ADJUSTED' else 'RECORD_UPDATED' end,
      abs(units_delta),case when p_inventory_id is null then 0 else stock.available_units-units_delta end,
      stock.available_units,case when p_inventory_id is null then 0 else stock.reserved_units end,
      stock.reserved_units,left(coalesce(p_note,''),500));
  end if;
  return stock;
end;
$$;

create or replace function public.update_blood_request_status(
  p_actor_id uuid, p_request_id uuid, p_status text, p_reason text default ''
)
returns public.blood_requests language plpgsql security definer set search_path=public
as $$
declare
  req public.blood_requests%rowtype;
  actor_role text;
  allowed boolean := false;
  old_available integer;
  old_reserved integer;
  old_status text;
  partner_user uuid;
begin
  select role into actor_role from public.profiles where id=p_actor_id and is_active;
  if actor_role is null then raise exception using errcode='42501',message='An active account is required'; end if;
  select * into req from public.blood_requests where id=p_request_id for update;
  if not found then raise exception using errcode='P0002',message='Blood request not found'; end if;
  old_status := req.status;
  if req.user_id=p_actor_id and p_status='CANCELLED' then
    allowed := true;
  elsif actor_role in ('admin','super_admin') then
    allowed := true;
  elsif req.partner_id is not null and exists(select 1 from public.blood_bank_partners p
      where p.id=req.partner_id and p.authorized_user_id=p_actor_id and p.is_active and p.verification_status='VERIFIED') then
    allowed := true;
  end if;
  if not allowed then raise exception using errcode='42501',message='Not authorized to update this blood request'; end if;
  if p_status not in ('UNDER_REVIEW','AVAILABILITY_CONFIRMED','READY_FOR_COLLECTION','FULFILLED','REJECTED','CANCELLED','EXPIRED') then
    raise exception using errcode='22023',message='Invalid blood request status';
  end if;
  if (req.status='REQUESTED' and p_status not in ('UNDER_REVIEW','REJECTED','CANCELLED'))
    or (req.status='UNDER_REVIEW' and p_status not in ('AVAILABILITY_CONFIRMED','REJECTED','CANCELLED'))
    or (req.status='AVAILABILITY_CONFIRMED' and p_status not in ('REJECTED','CANCELLED'))
    or (req.status='RESERVED' and p_status not in ('READY_FOR_COLLECTION','CANCELLED','EXPIRED'))
    or (req.status='READY_FOR_COLLECTION' and p_status not in ('FULFILLED','CANCELLED','EXPIRED'))
    or req.status in ('FULFILLED','REJECTED','CANCELLED','EXPIRED') then
    raise exception using errcode='23514',message='Invalid blood request status transition';
  end if;
  if p_status='REJECTED' and char_length(trim(coalesce(p_reason,'')))<3 then
    raise exception using errcode='22023',message='A rejection reason is required';
  end if;
  if p_status in ('CANCELLED','EXPIRED') and req.inventory_id is not null and req.reserved_units>0 then
    select available_units,reserved_units into old_available,old_reserved from public.blood_inventory where id=req.inventory_id for update;
    update public.blood_inventory set reserved_units=greatest(0,reserved_units-req.reserved_units),
      status=case when status='QUARANTINED' then 'QUARANTINED'
        when available_units-reserved_units+req.reserved_units=0 then 'OUT_OF_STOCK' else 'AVAILABLE' end,
      updated_by=p_actor_id where id=req.inventory_id;
    insert into public.blood_inventory_transactions(inventory_id,actor_id,action,units,available_before,available_after,reserved_before,reserved_after,blood_request_id,note)
    values(req.inventory_id,p_actor_id,'RELEASED',req.reserved_units,old_available,old_available,old_reserved,old_reserved-req.reserved_units,req.id,'Reservation released after request cancellation or expiry');
  elsif p_status='FULFILLED' and req.inventory_id is not null and req.reserved_units>0 then
    select available_units,reserved_units into old_available,old_reserved from public.blood_inventory where id=req.inventory_id for update;
    update public.blood_inventory set available_units=available_units-req.reserved_units,
      reserved_units=reserved_units-req.reserved_units,
      status=case when available_units-reserved_units=0 then 'OUT_OF_STOCK' else status end,
      updated_by=p_actor_id where id=req.inventory_id;
    insert into public.blood_inventory_transactions(inventory_id,actor_id,action,units,available_before,available_after,reserved_before,reserved_after,blood_request_id,note)
    values(req.inventory_id,p_actor_id,'FULFILLED',req.reserved_units,old_available,old_available-req.reserved_units,old_reserved,old_reserved-req.reserved_units,req.id,'Reserved units issued by verified partner');
  end if;
  update public.blood_requests set status=p_status,
    rejection_reason=case when p_status='REJECTED' then left(trim(p_reason),1000) else rejection_reason end,
    reserved_units=case when p_status in ('FULFILLED','CANCELLED','EXPIRED') then 0 else reserved_units end
    where id=req.id returning * into req;
  insert into public.blood_request_status_history(request_id,actor_id,old_status,new_status,note)
  values(req.id,p_actor_id,old_status,p_status,left(coalesce(p_reason,''),1000));
  insert into public.emergency_notifications(user_id,request_type,request_id,notification_type,title,message)
  values(req.user_id,'BLOOD',req.id,'BLOOD_STATUS_'||p_status,'Blood request update',
    case when p_status='REJECTED' then left(trim(p_reason),1000) else 'Your blood request status is now '||replace(lower(p_status),'_',' ')||'.' end);
  if req.partner_id is not null then
    select authorized_user_id into partner_user from public.blood_bank_partners where id=req.partner_id;
  end if;
  if partner_user is not null and partner_user<>p_actor_id then
    insert into public.emergency_notifications(user_id,request_type,request_id,notification_type,title,message)
    values(partner_user,'BLOOD',req.id,'BLOOD_STATUS_'||p_status,'Assigned blood request update',
      'An assigned blood request is now '||replace(lower(p_status),'_',' ')||'.');
  end if;
  return req;
end;
$$;

create or replace function public.create_ambulance_request(
  p_actor_id uuid,p_requester_name text,p_contact_phone text,p_pickup_location text,
  p_pickup_latitude double precision,p_pickup_longitude double precision,p_location_consent boolean,
  p_destination_hospital text,p_emergency_type text,p_requested_category text,
  p_number_of_patients integer,p_instructions text
)
returns public.ambulance_requests language plpgsql security definer set search_path=public
as $$
declare req public.ambulance_requests%rowtype;
begin
  if not exists(select 1 from public.profiles where id=p_actor_id and is_active) then
    raise exception using errcode='42501',message='An active signed-in account is required';
  end if;
  insert into public.ambulance_requests(user_id,requester_name,contact_phone,pickup_location,
    pickup_latitude,pickup_longitude,location_consent,destination_hospital,emergency_type,
    requested_category,number_of_patients,additional_instructions)
  values(p_actor_id,left(trim(p_requester_name),100),trim(p_contact_phone),left(trim(p_pickup_location),300),
    p_pickup_latitude,p_pickup_longitude,p_location_consent,left(trim(coalesce(p_destination_hospital,'')),160),
    p_emergency_type,p_requested_category,p_number_of_patients,left(trim(coalesce(p_instructions,'')),1000))
  returning * into req;
  insert into public.ambulance_status_history(request_id,actor_id,old_status,new_status,note)
  values(req.id,p_actor_id,null,'REQUESTED','Request submitted by the requester');
  insert into public.emergency_notifications(user_id,request_type,request_id,notification_type,title,message)
  select id,'AMBULANCE',req.id,'AMBULANCE_REQUEST_CREATED','New ambulance request','A new ambulance coordination request needs administrator review.'
  from public.profiles where role in ('admin','super_admin') and is_active;
  return req;
end;
$$;

create or replace function public.assign_ambulance_request(
  p_actor_id uuid,p_request_id uuid,p_provider_id uuid,p_vehicle_id uuid
)
returns public.ambulance_requests language plpgsql security definer set search_path=public
as $$
declare
  req public.ambulance_requests%rowtype;
  provider public.ambulance_providers%rowtype;
  vehicle public.ambulance_vehicles%rowtype;
  assignment public.ambulance_assignments%rowtype;
  old_status text;
begin
  if not exists(select 1 from public.profiles where id=p_actor_id and is_active and role in ('admin','super_admin')) then
    raise exception using errcode='42501',message='Only an administrator can dispatch an ambulance';
  end if;
  select * into req from public.ambulance_requests where id=p_request_id for update;
  if not found then raise exception using errcode='P0002',message='Ambulance request not found'; end if;
  old_status := req.status;
  if req.status not in ('REQUESTED','DISPATCH_PENDING') or req.assigned_vehicle_id is not null then
    raise exception using errcode='23514',message='Ambulance request is not available for assignment';
  end if;
  select * into provider from public.ambulance_providers where id=p_provider_id for update;
  if not found or not provider.is_active or provider.verification_status<>'VERIFIED' then
    raise exception using errcode='23514',message='Ambulance provider is not verified and active';
  end if;
  select * into vehicle from public.ambulance_vehicles where id=p_vehicle_id and provider_id=p_provider_id for update;
  if not found or not vehicle.is_active or vehicle.availability_status<>'AVAILABLE' then
    raise exception using errcode='23514',message='Selected ambulance vehicle is not available';
  end if;
  if req.requested_category<>'ANY' and req.requested_category<>vehicle.category then
    raise exception using errcode='23514',message='Vehicle category does not match request';
  end if;
  insert into public.ambulance_assignments(request_id,provider_id,vehicle_id,assigned_by)
  values(req.id,provider.id,vehicle.id,p_actor_id) returning * into assignment;
  update public.ambulance_vehicles set availability_status='BUSY' where id=vehicle.id;
  update public.ambulance_requests set assigned_provider_id=provider.id,assigned_vehicle_id=vehicle.id,
    assignment_id=assignment.id,status='AMBULANCE_ASSIGNED' where id=req.id returning * into req;
  insert into public.ambulance_status_history(request_id,actor_id,old_status,new_status,note)
  values(req.id,p_actor_id,old_status,'AMBULANCE_ASSIGNED','Admin assigned a verified provider; awaiting provider acceptance');
  insert into public.emergency_notifications(user_id,request_type,request_id,notification_type,title,message)
  values(req.user_id,'AMBULANCE',req.id,'AMBULANCE_ASSIGNED','Provider assigned','A verified provider has been assigned. Dispatch is not confirmed until the provider accepts.');
  if provider.authorized_user_id is not null then
    insert into public.emergency_notifications(user_id,request_type,request_id,notification_type,title,message)
    values(provider.authorized_user_id,'AMBULANCE',req.id,'AMBULANCE_ASSIGNMENT','New request assignment','A request was assigned to your verified provider account. Review it in the provider panel; dispatch is not yet confirmed.');
  end if;
  return req;
end;
$$;

create or replace function public.update_ambulance_request_status(
  p_actor_id uuid,p_request_id uuid,p_status text,p_reason text default '',p_estimated_arrival_at timestamptz default null
)
returns public.ambulance_requests language plpgsql security definer set search_path=public
as $$
declare
  req public.ambulance_requests%rowtype;
  actor_role text;
  provider_user uuid;
  allowed boolean := false;
  old_status text;
begin
  select role into actor_role from public.profiles where id=p_actor_id and is_active;
  if actor_role is null then raise exception using errcode='42501',message='An active account is required'; end if;
  select * into req from public.ambulance_requests where id=p_request_id for update;
  if not found then raise exception using errcode='P0002',message='Ambulance request not found'; end if;
  old_status := req.status;
  if req.user_id=p_actor_id and p_status='CANCELLED'
    and req.status in ('REQUESTED','DISPATCH_PENDING','AMBULANCE_ASSIGNED') then
    allowed := true;
  elsif actor_role in ('admin','super_admin') then
    allowed := true;
  elsif req.assigned_provider_id is not null then
    select authorized_user_id into provider_user from public.ambulance_providers
      where id=req.assigned_provider_id and is_active and verification_status='VERIFIED';
    allowed := provider_user is not null and provider_user=p_actor_id;
  end if;
  if not allowed then raise exception using errcode='42501',message='Not authorized to update this ambulance request'; end if;
  if p_status not in ('DISPATCH_PENDING','ACCEPTED','EN_ROUTE','ARRIVED','PATIENT_PICKED_UP','COMPLETED','CANCELLED','REJECTED') then
    raise exception using errcode='22023',message='Invalid ambulance request status';
  end if;
  if (req.status='REQUESTED' and p_status not in ('DISPATCH_PENDING','REJECTED','CANCELLED'))
    or (req.status='DISPATCH_PENDING' and p_status not in ('REJECTED','CANCELLED'))
    or (req.status='AMBULANCE_ASSIGNED' and p_status not in ('ACCEPTED','REJECTED','CANCELLED'))
    or (req.status='ACCEPTED' and p_status not in ('EN_ROUTE','CANCELLED'))
    or (req.status='EN_ROUTE' and p_status not in ('ARRIVED','CANCELLED'))
    or (req.status='ARRIVED' and p_status not in ('PATIENT_PICKED_UP','CANCELLED'))
    or (req.status='PATIENT_PICKED_UP' and p_status not in ('COMPLETED','CANCELLED'))
    or req.status in ('COMPLETED','REJECTED','CANCELLED') then
    raise exception using errcode='23514',message='Invalid ambulance request status transition';
  end if;
  if p_status='REJECTED' and char_length(trim(coalesce(p_reason,'')))<3 then
    raise exception using errcode='22023',message='A rejection reason is required';
  end if;
  if p_status in ('ACCEPTED','EN_ROUTE','ARRIVED','PATIENT_PICKED_UP','COMPLETED') then
    if provider_user is distinct from p_actor_id then
      raise exception using errcode='42501',message='Only the authorized provider can confirm dispatch progress';
    end if;
  end if;
  update public.ambulance_requests set status=p_status,
    rejection_reason=case when p_status='REJECTED' then left(trim(p_reason),1000) else rejection_reason end,
    estimated_arrival_at=case when p_status in ('ACCEPTED','EN_ROUTE') then p_estimated_arrival_at else estimated_arrival_at end
    where id=req.id returning * into req;
  if req.assignment_id is not null then
    update public.ambulance_assignments set
      status=case p_status when 'ACCEPTED' then 'ACCEPTED' when 'EN_ROUTE' then 'EN_ROUTE'
        when 'ARRIVED' then 'ARRIVED' when 'PATIENT_PICKED_UP' then 'PICKED_UP'
        when 'COMPLETED' then 'COMPLETED' when 'CANCELLED' then 'CANCELLED'
        when 'REJECTED' then 'REJECTED' else status end,
      accepted_at=case when p_status='ACCEPTED' then now() else accepted_at end,
      completed_at=case when p_status in ('COMPLETED','CANCELLED','REJECTED') then now() else completed_at end
    where id=req.assignment_id;
  end if;
  if p_status in ('COMPLETED','CANCELLED','REJECTED') and req.assigned_vehicle_id is not null then
    update public.ambulance_vehicles set availability_status='AVAILABLE' where id=req.assigned_vehicle_id and is_active;
  end if;
  if req.assigned_provider_id is not null then
    select authorized_user_id into provider_user from public.ambulance_providers where id=req.assigned_provider_id;
  end if;
  insert into public.ambulance_status_history(request_id,actor_id,old_status,new_status,note)
  values(req.id,p_actor_id,old_status,p_status,left(coalesce(p_reason,''),1000));
  insert into public.emergency_notifications(user_id,request_type,request_id,notification_type,title,message)
  values(req.user_id,'AMBULANCE',req.id,'AMBULANCE_STATUS_'||p_status,'Ambulance request update',
    case when p_status='REJECTED' then left(trim(p_reason),1000)
      when p_status='ACCEPTED' then 'A verified ambulance provider accepted your request.'
      when p_status='EN_ROUTE' then 'The verified provider reported that the ambulance is en route.'
      else 'Your ambulance request status is now '||replace(lower(p_status),'_',' ')||'.' end);
  if provider_user is not null and provider_user<>p_actor_id then
    insert into public.emergency_notifications(user_id,request_type,request_id,notification_type,title,message)
    values(provider_user,'AMBULANCE',req.id,'AMBULANCE_STATUS_'||p_status,'Ambulance assignment update',
      'An assigned ambulance request is now '||replace(lower(p_status),'_',' ')||'.');
  end if;
  return req;
end;
$$;

alter table public.blood_bank_partners enable row level security;
alter table public.blood_inventory enable row level security;
alter table public.blood_inventory_transactions enable row level security;
alter table public.blood_requests enable row level security;
alter table public.blood_request_status_history enable row level security;
alter table public.ambulance_providers enable row level security;
alter table public.ambulance_vehicles enable row level security;
alter table public.ambulance_requests enable row level security;
alter table public.ambulance_assignments enable row level security;
alter table public.ambulance_status_history enable row level security;
alter table public.emergency_notifications enable row level security;
alter table public.emergency_service_settings enable row level security;

create policy "emergency_blood_partners_admin" on public.blood_bank_partners for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_blood_partners_owner_read" on public.blood_bank_partners for select to authenticated
using(authorized_user_id=auth.uid());
create policy "emergency_blood_inventory_admin" on public.blood_inventory for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_blood_inventory_partner_read" on public.blood_inventory for select to authenticated
using(exists(select 1 from public.blood_bank_partners p where p.id=partner_id and p.authorized_user_id=auth.uid()));
create policy "emergency_blood_inventory_partner_update" on public.blood_inventory for update to authenticated
using(exists(select 1 from public.blood_bank_partners p where p.id=partner_id and p.authorized_user_id=auth.uid() and p.is_active and p.verification_status='VERIFIED'))
with check(exists(select 1 from public.blood_bank_partners p where p.id=partner_id and p.authorized_user_id=auth.uid() and p.is_active and p.verification_status='VERIFIED'));
create policy "emergency_blood_inventory_tx_admin" on public.blood_inventory_transactions for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_blood_inventory_tx_partner_read" on public.blood_inventory_transactions for select to authenticated
using(exists(select 1 from public.blood_inventory i join public.blood_bank_partners p on p.id=i.partner_id where i.id=inventory_id and p.authorized_user_id=auth.uid()));
create policy "emergency_blood_requests_owner" on public.blood_requests for select to authenticated using(user_id=auth.uid());
create policy "emergency_blood_requests_admin" on public.blood_requests for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_blood_requests_partner_read" on public.blood_requests for select to authenticated
using(partner_id is not null and exists(select 1 from public.blood_bank_partners p where p.id=partner_id and p.authorized_user_id=auth.uid()));
create policy "emergency_blood_history_owner" on public.blood_request_status_history for select to authenticated
using(exists(select 1 from public.blood_requests r where r.id=request_id and r.user_id=auth.uid()));
create policy "emergency_blood_history_partner_read" on public.blood_request_status_history for select to authenticated
using(exists(select 1 from public.blood_requests r join public.blood_bank_partners p on p.id=r.partner_id where r.id=request_id and p.authorized_user_id=auth.uid()));
create policy "emergency_blood_history_admin" on public.blood_request_status_history for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_providers_admin" on public.ambulance_providers for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_providers_owner_read" on public.ambulance_providers for select to authenticated
using(authorized_user_id=auth.uid());
create policy "emergency_vehicles_admin" on public.ambulance_vehicles for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_vehicles_owner_read" on public.ambulance_vehicles for select to authenticated
using(exists(select 1 from public.ambulance_providers p where p.id=provider_id and p.authorized_user_id=auth.uid()));
create policy "emergency_requests_owner" on public.ambulance_requests for select to authenticated using(user_id=auth.uid());
create policy "emergency_requests_admin" on public.ambulance_requests for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_requests_provider_read" on public.ambulance_requests for select to authenticated
using(assigned_provider_id is not null and exists(select 1 from public.ambulance_providers p where p.id=assigned_provider_id and p.authorized_user_id=auth.uid()));
create policy "emergency_assignments_admin" on public.ambulance_assignments for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_assignments_owner_read" on public.ambulance_assignments for select to authenticated
using(exists(select 1 from public.ambulance_requests r where r.id=request_id and r.user_id=auth.uid()));
create policy "emergency_assignments_provider_read" on public.ambulance_assignments for select to authenticated
using(exists(select 1 from public.ambulance_providers p where p.id=provider_id and p.authorized_user_id=auth.uid()));
create policy "emergency_ambulance_history_owner" on public.ambulance_status_history for select to authenticated
using(exists(select 1 from public.ambulance_requests r where r.id=request_id and r.user_id=auth.uid()));
create policy "emergency_ambulance_history_provider_read" on public.ambulance_status_history for select to authenticated
using(exists(select 1 from public.ambulance_requests r join public.ambulance_providers p on p.id=r.assigned_provider_id where r.id=request_id and p.authorized_user_id=auth.uid()));
create policy "emergency_ambulance_history_admin" on public.ambulance_status_history for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_notifications_owner" on public.emergency_notifications for select to authenticated using(user_id=auth.uid());
create policy "emergency_notifications_owner_update" on public.emergency_notifications for update to authenticated
using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy "emergency_notifications_admin" on public.emergency_notifications for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy "emergency_settings_public" on public.emergency_service_settings for select to anon,authenticated using(is_public);
create policy "emergency_settings_admin" on public.emergency_service_settings for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());

revoke all on public.blood_bank_partners,public.blood_inventory,public.blood_inventory_transactions,
  public.blood_requests,public.blood_request_status_history,public.ambulance_providers,
  public.ambulance_vehicles,public.ambulance_requests,public.ambulance_assignments,
  public.ambulance_status_history,public.emergency_notifications,public.emergency_service_settings
from anon,authenticated;
grant select on public.public_blood_availability,public.public_verified_blood_partners to anon,authenticated;
grant select on public.blood_bank_partners,public.blood_inventory,public.blood_inventory_transactions,
  public.blood_requests,public.blood_request_status_history,public.ambulance_providers,
  public.ambulance_vehicles,public.ambulance_requests,public.ambulance_assignments,
  public.ambulance_status_history,public.emergency_notifications to authenticated;
grant update(read_at) on public.emergency_notifications to authenticated;
grant select on public.emergency_service_settings to anon,authenticated;

revoke all on function public.reserve_blood_request(uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.create_blood_request(uuid,text,text,text,integer,text,text,timestamptz,text,text,text,text) from public,anon,authenticated;
revoke all on function public.save_blood_inventory(uuid,uuid,uuid,text,text,text,integer,date,timestamptz,text,text,text) from public,anon,authenticated;
revoke all on function public.create_ambulance_request(uuid,text,text,text,double precision,double precision,boolean,text,text,text,integer,text) from public,anon,authenticated;
revoke all on function public.update_blood_request_status(uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function public.assign_ambulance_request(uuid,uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.update_ambulance_request_status(uuid,uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.reserve_blood_request(uuid,uuid,uuid) to service_role;
grant execute on function public.create_blood_request(uuid,text,text,text,integer,text,text,timestamptz,text,text,text,text) to service_role;
grant execute on function public.save_blood_inventory(uuid,uuid,uuid,text,text,text,integer,date,timestamptz,text,text,text) to service_role;
grant execute on function public.create_ambulance_request(uuid,text,text,text,double precision,double precision,boolean,text,text,text,integer,text) to service_role;
grant execute on function public.update_blood_request_status(uuid,uuid,text,text) to service_role;
grant execute on function public.assign_ambulance_request(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.update_ambulance_request_status(uuid,uuid,text,text,timestamptz) to service_role;
