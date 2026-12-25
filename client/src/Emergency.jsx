import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { useAuth } from './AuthContext';

const bloodGroups = ['A+','A-','B+','B-','AB+','AB-','O+','O-'];
const components = [
  ['WHOLE_BLOOD','Whole blood'], ['PRBC','Red cells (PRBC)'], ['PLATELETS','Platelets'],
  ['FFP','Fresh frozen plasma'], ['OTHER','Other component'],
];
const bloodUrgencies = [['CRITICAL','Critical'],['URGENT','Urgent'],['NORMAL','Normal']];
const emergencyTypes = [
  ['MEDICAL_EMERGENCY','Medical emergency'],['ACCIDENT','Accident'],
  ['PATIENT_TRANSFER','Patient transfer'],['HOSPITAL_TRANSFER','Hospital transfer'],['OTHER','Other'],
];
const vehicleCategories = [
  ['ANY','Any suitable type'],
  ['BLS','Basic Life Support (BLS)'],
  ['ALS','Advanced Life Support (ALS)'],
  ['PATIENT_TRANSPORT','Patient transport'],
  ['OTHER','Other'],
];
const transitionLabels = {
  REQUESTED: 'Request received',
  UNDER_REVIEW: 'Under review',
  AVAILABILITY_CONFIRMED: 'Availability confirmed',
  RESERVED: 'Reserved at partner',
  READY_FOR_COLLECTION: 'Ready for collection',
  FULFILLED: 'Fulfilled',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  DISPATCH_PENDING: 'Awaiting dispatch assignment',
  AMBULANCE_ASSIGNED: 'Provider assigned — awaiting acceptance',
  ACCEPTED: 'Provider accepted',
  EN_ROUTE: 'Provider reported en route',
  ARRIVED: 'Provider reported arrived',
  PATIENT_PICKED_UP: 'Patient picked up',
  COMPLETED: 'Completed',
};
const label = (value) => transitionLabels[value] || String(value || '').replaceAll('_',' ').toLowerCase();
const vehicleCategoryName = (category) => vehicleCategories.find(([value]) => value === category)?.[1] || label(category);
const asLocalDateTime = (date) => {
  const adjusted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return adjusted.toISOString().slice(0, 16);
};

function useLoad(path, refresh = 0) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  useEffect(() => {
    let active = true;
    setState((old) => ({ ...old, loading: true, error: '' }));
    api.get(path).then((data) => {
      if (active) setState({ data, error: '', loading: false });
    }).catch((error) => {
      if (active) setState({ data: null, error: error.message, loading: false });
    });
    return () => { active = false; };
  }, [path, refresh]);
  return state;
}

function EmergencyNotice() {
  return <aside className="emergency-safety">
    <b>Emergency information</b>
    <p>Ask Ambernath does not replace emergency medical services, a hospital, or a blood bank. For a life-threatening situation, contact local emergency services directly. Request submission does not guarantee service or availability.</p>
  </aside>;
}

function ConfiguredPhone({ phone, title }) {
  const dialable = phone?.replace(/[^\d+]/g, '');
  return phone ? <a className="primary-btn" href={`tel:${dialable}`}>Call {title}: {phone}</a>
    : <p className="emergency-unconfigured">{title} contact is not configured. Do not rely on this app for emergency contact numbers.</p>;
}

export function EmergencyHome() {
  const availability = useLoad('/emergency/blood/availability');
  const { user } = useAuth();
  const bloodRows = availability.data?.availability || [];
  return <div className="emergency-page">
    <header className="emergency-hero">
      <span className="emergency-eyebrow">AMBERNATH COMMUNITY SUPPORT</span>
      <h1>Emergency services</h1>
      <p>Blood availability and admin-assisted ambulance request coordination.</p>
    </header>
    <EmergencyNotice/>
    <div className="emergency-service-grid">
      <article className="card emergency-service-card">
        <div className="emergency-service-icon">🩸</div><h2>Blood availability &amp; requests</h2>
        <p>See fresh stock from verified partners. The treating hospital/blood bank must confirm suitability and crossmatch.</p>
        {availability.loading ? <p>Checking verified inventory…</p> : availability.error ? <p className="emergency-error">{availability.error}</p> :
          <p><b>{bloodRows.length ? bloodRows.length : 'No'} blood group/component categories</b> currently have verified, recently updated stock.</p>}
        <div className="emergency-actions"><Link className="primary-btn" to="/emergency/blood">View stock &amp; request</Link><Link className="ghost-btn" to="/emergency/requests">My requests</Link></div>
      </article>
      <article className="card emergency-service-card">
        <div className="emergency-service-icon">🚑</div><h2>Ambulance request</h2>
        <p>Requests are reviewed by an administrator. A verified provider must accept before dispatch is shown as confirmed.</p>
        <p className="emergency-muted">Live map tracking and automated provider dispatch are not configured. Status updates are provided only when reported by an authorized provider.</p>
        <div className="emergency-actions"><Link className="primary-btn" to="/emergency/ambulance">Request coordination</Link><Link className="ghost-btn" to="/emergency/requests">Track a request</Link></div>
      </article>
    </div>
    {user?.role === 'business_owner' && <p className="emergency-muted">Verified provider account? Open the <Link to="/emergency/provider">ambulance provider panel</Link> or <Link to="/emergency/blood/partner">blood partner panel</Link> when linked by an administrator.</p>}
    <section className="card emergency-stock">
      <div className="section-head"><h2>Recently verified blood inventory</h2><span>Updated within 24 hours</span></div>
      {availability.loading ? <p>Loading stock…</p> : availability.error ? <p className="emergency-error">{availability.error}</p> :
        bloodRows.length ? <div className="emergency-stock-grid">{bloodRows.map((row) => <article key={`${row.blood_group}-${row.component_type}`}>
          <b>{row.blood_group} · {componentLabel(row.component_type)}</b>
          <span>{row.available_units} unit{row.available_units === 1 ? '' : 's'} reported</span>
          <small>{row.verified_partner_count} verified partner{row.verified_partner_count === 1 ? '' : 's'} · last checked {new Date(row.last_inventory_update).toLocaleString()}</small>
        </article>)}</div> : <p className="emergency-muted">No inventory has been configured by verified blood partners. This does not indicate that local blood is unavailable.</p>}
    </section>
  </div>;
}

function componentLabel(value) {
  return components.find(([key]) => key === value)?.[1] || value;
}

export function BloodRequestPage() {
  const availability = useLoad('/emergency/blood/availability');
  const partners = useLoad('/emergency/blood/partners');
  const settings = useLoad('/emergency/settings');
  const [refresh, setRefresh] = useState(0);
  const [form, setForm] = useState({
    requestReferenceName: '', bloodGroup: 'O+', componentType: 'PRBC', unitsRequired: 1,
    hospitalName: '', hospitalLocation: '', requiredAt: asLocalDateTime(new Date(Date.now() + 60 * 60 * 1000)),
    contactPhone: '', alternatePhone: '', urgency: 'URGENT', additionalInformation: '', accuracyConfirmed: false,
  });
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  const mine = useLoad('/emergency/requests/my', refresh);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setError(''); setSuccess('');
    try {
      const request = await api.post('/emergency/requests/blood', {
        ...form, unitsRequired: Number(form.unitsRequired), requiredAt: new Date(form.requiredAt).toISOString(),
      });
      setSuccess(`Request ${request.request.id.slice(0, 8)} submitted. It is not a reservation or a confirmation of compatibility.`);
      setRefresh((value) => value + 1);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };
  return <div className="emergency-page">
    <header className="emergency-hero compact"><h1>Blood availability &amp; request</h1><p>Only recent inventory records from verified blood partners are shown.</p></header>
    <EmergencyNotice/>
    <section className="card emergency-stock">
      <h2>Verified inventory</h2>
      {availability.loading ? <p>Loading…</p> : availability.error ? <p className="emergency-error">{availability.error}</p> :
        availability.data?.availability?.length ? <div className="emergency-stock-grid">{availability.data.availability.map((row) => <article key={`${row.blood_group}-${row.component_type}`}><b>{row.blood_group} · {componentLabel(row.component_type)}</b><span>{row.available_units} unreserved unit{row.available_units === 1 ? '' : 's'}</span><small>{row.verified_partner_count} verified partner{row.verified_partner_count === 1 ? '' : 's'} · checked {new Date(row.last_inventory_update).toLocaleString()}</small></article>)}</div> :
          <p className="emergency-muted">No recent verified inventory is listed. No stock has been invented; contact a hospital/blood bank directly.</p>}
    </section>
    <section className="card emergency-stock">
      <h2>Verified blood partners</h2>
      {partners.loading ? <p>Loading partner contacts…</p> : partners.error ? <p className="emergency-error">{partners.error}</p> :
        partners.data.partners.length ? <div className="emergency-stock-grid">{partners.data.partners.map((partner) => <article key={partner.id}>
          <b>{partner.name}</b><span>{partner.service_area} · {partner.partner_type.replaceAll('_',' ').toLowerCase()}</span>
          <small>{partner.address}</small><a className="emergency-map-link" href={`tel:${partner.contact_phone.replace(/[^\d+]/g, '')}`}>Call {partner.contact_phone}</a>
        </article>)}</div> : <p className="emergency-unconfigured">No blood partners are configured and verified yet.</p>}
    </section>
    <div className="card emergency-contact"><h2>Configured blood-bank contact</h2>
      {settings.loading ? <p>Loading configured contact…</p> : settings.error ? <p className="emergency-error">{settings.error}</p> :
        <ConfiguredPhone phone={settings.data?.settings?.blood_bank_contact_phone} title="blood bank"/>}
    </div>
    <form className="card emergency-form" onSubmit={submit}>
      <h2>Submit a blood request</h2>
      <p className="emergency-muted">A request is not a reservation. The blood bank and treating clinician confirm availability, suitability, and crossmatch.</p>
      <div className="emergency-form-grid">
        <label>Patient/request reference (avoid sensitive details)<input required minLength={2} maxLength={100} value={form.requestReferenceName} onChange={(event) => update('requestReferenceName', event.target.value)}/></label>
        <label>Blood group<select value={form.bloodGroup} onChange={(event) => update('bloodGroup', event.target.value)}>{bloodGroups.map((group) => <option key={group}>{group}</option>)}</select></label>
        <label>Component<select value={form.componentType} onChange={(event) => update('componentType', event.target.value)}>{components.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
        <label>Units requested<input type="number" min="1" max="20" required value={form.unitsRequired} onChange={(event) => update('unitsRequired', event.target.value)}/></label>
        <label>Hospital / treating facility<input required maxLength={160} value={form.hospitalName} onChange={(event) => update('hospitalName', event.target.value)}/></label>
        <label>Hospital location<input required minLength={4} maxLength={300} value={form.hospitalLocation} onChange={(event) => update('hospitalLocation', event.target.value)}/></label>
        <label>Required by<input type="datetime-local" required value={form.requiredAt} onChange={(event) => update('requiredAt', event.target.value)}/></label>
        <label>Urgency<select value={form.urgency} onChange={(event) => update('urgency', event.target.value)}>{bloodUrgencies.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
        <label>Contact phone<input type="tel" required maxLength={18} value={form.contactPhone} onChange={(event) => update('contactPhone', event.target.value)}/></label>
        <label>Alternate phone (optional)<input type="tel" maxLength={18} value={form.alternatePhone} onChange={(event) => update('alternatePhone', event.target.value)}/></label>
      </div>
      <label>Additional information (do not enter medical records)<textarea maxLength={1000} value={form.additionalInformation} onChange={(event) => update('additionalInformation', event.target.value)}/></label>
      <label className="emergency-check"><input type="checkbox" required checked={form.accuracyConfirmed} onChange={(event) => update('accuracyConfirmed', event.target.checked)}/> I confirm the information is accurate and understand this request does not reserve blood or confirm medical compatibility.</label>
      {error && <p className="emergency-error" role="alert">{error}</p>}
      {success && <p className="emergency-success" role="status">{success}</p>}
      <button className="primary-btn" disabled={busy}>{busy ? 'Submitting…' : 'Submit blood request'}</button>
    </form>
    <section className="emergency-section">
      <h2>My recent blood requests</h2>
      {mine.loading ? <p>Loading…</p> : mine.error ? <p className="emergency-error">{mine.error}</p> :
        (mine.data?.bloodRequests || []).length ? <RequestList requests={mine.data.bloodRequests} kind="BLOOD" onChanged={() => setRefresh((value) => value + 1)}/> :
          <p className="emergency-muted">You have not submitted a blood request.</p>}
    </section>
  </div>;
}

export function BloodPartnerPanel() {
  const [refresh, setRefresh] = useState(0);
  const result = useLoad('/emergency/blood/partner/overview', refresh);
  const [editingId, setEditingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    bloodGroup: 'O+', componentType: 'PRBC', componentLabel: '', availableUnits: 0,
    expiryDate: '', collectedAt: '', storageFacility: '', status: 'AVAILABLE', note: '',
  });
  const edit = (item) => {
    setEditingId(item.id);
    setForm({
      bloodGroup: item.blood_group, componentType: item.component_type, componentLabel: item.component_label || '',
      availableUnits: item.available_units, expiryDate: item.expiry_date,
      collectedAt: item.collected_at ? asLocalDateTime(new Date(item.collected_at)) : '',
      storageFacility: item.storage_facility, status: ['AVAILABLE','LOW_STOCK','QUARANTINED'].includes(item.status) ? item.status : 'AVAILABLE',
      note: '',
    });
  };
  const reset = () => {
    setEditingId('');
    setForm({ bloodGroup: 'O+', componentType: 'PRBC', componentLabel: '', availableUnits: 0, expiryDate: '', collectedAt: '', storageFacility: '', status: 'AVAILABLE', note: '' });
  };
  const save = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    const payload = {
      ...form, partnerId: result.data.partner.id, availableUnits: Number(form.availableUnits),
      collectedAt: form.collectedAt ? new Date(form.collectedAt).toISOString() : null,
    };
    try {
      if (editingId) await api.patch(`/emergency/blood/partner/inventory/${editingId}`, payload);
      else await api.post('/emergency/blood/partner/inventory', payload);
      reset(); setRefresh((value) => value + 1);
    } catch (saveError) { setError(saveError.message); }
    finally { setBusy(false); }
  };
  const updateRequest = async (request, status) => {
    setError('');
    try {
      await api.patch(`/emergency/blood/requests/${request.id}/status`, { status });
      setRefresh((value) => value + 1);
    } catch (updateError) { setError(updateError.message); }
  };
  if (result.loading) return <div className="emergency-page"><p>Loading partner panel…</p></div>;
  if (result.error) return <div className="emergency-page"><p className="emergency-error" role="alert">{result.error}</p><p className="emergency-muted">Partner access is granted only after an administrator links and verifies this account.</p></div>;
  const { partner, inventory, requests } = result.data;
  return <div className="emergency-page">
    <header className="emergency-hero compact"><h1>{partner.name}</h1><p>Verified blood partner · {partner.service_area}</p></header>
    <EmergencyNotice/>
    {error && <p className="emergency-error" role="alert">{error}</p>}
    <section className="emergency-admin-section"><h2>Inventory records</h2>
      {inventory.map((item) => <article className="card emergency-admin-row" key={item.id}>
        <div><b>{item.blood_group} · {componentLabel(item.component_type)} · {item.available_units - item.reserved_units} unreserved</b><p>{item.storage_facility} · expires {item.expiry_date}</p><small>{item.status} · last verified {new Date(item.last_verified_at).toLocaleString()}</small></div>
        <button className="ghost-btn" onClick={() => edit(item)}>Update stock record</button>
      </article>)}
      {!inventory.length && <p className="emergency-muted">No inventory records yet. Add only stock physically confirmed by your facility.</p>}
    </section>
    <form className="card emergency-form" onSubmit={save}><h2>{editingId ? 'Update verified inventory' : 'Add verified inventory'}</h2>
      <p className="emergency-muted">Saving re-verifies the record now. Expired, quarantined, or stale records are not shown publicly.</p>
      <div className="emergency-form-grid">
        <label>Blood group<select value={form.bloodGroup} onChange={(event) => setForm({ ...form, bloodGroup: event.target.value })}>{bloodGroups.map((group) => <option key={group}>{group}</option>)}</select></label>
        <label>Component<select value={form.componentType} onChange={(event) => setForm({ ...form, componentType: event.target.value })}>{components.map(([key,text]) => <option key={key} value={key}>{text}</option>)}</select></label>
        <label>Component details<input maxLength={100} value={form.componentLabel} onChange={(event) => setForm({ ...form, componentLabel: event.target.value })}/></label>
        <label>Total units<input type="number" min="0" max="10000" required value={form.availableUnits} onChange={(event) => setForm({ ...form, availableUnits: event.target.value })}/></label>
        <label>Expiry date<input type="date" required value={form.expiryDate} onChange={(event) => setForm({ ...form, expiryDate: event.target.value })}/></label>
        <label>Collected at (optional)<input type="datetime-local" value={form.collectedAt} onChange={(event) => setForm({ ...form, collectedAt: event.target.value })}/></label>
        <label>Storage facility<input required minLength={2} maxLength={200} value={form.storageFacility} onChange={(event) => setForm({ ...form, storageFacility: event.target.value })}/></label>
        <label>Stock state<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="AVAILABLE">Available</option><option value="LOW_STOCK">Low stock</option><option value="QUARANTINED">Quarantined — not public</option></select></label>
      </div>
      <label>Verification note<input maxLength={500} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })}/></label>
      <div className="emergency-actions"><button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : editingId ? 'Update inventory' : 'Add inventory'}</button>{editingId && <button className="ghost-btn" type="button" onClick={reset}>Stop editing</button>}</div>
    </form>
    <section className="emergency-admin-section"><h2>Assigned blood requests</h2>
      {requests.length ? requests.map((request) => <article className="card emergency-admin-row" key={request.id}>
        <div><b>{request.blood_group} · {componentLabel(request.component_type)} · {request.units_required} unit(s) · {label(request.status)}</b>
          <p>{request.request_reference_name} · {request.hospital_name}, {request.hospital_location}</p><p>{request.contact_phone} · required {new Date(request.required_at).toLocaleString()}</p>
        </div><div className="emergency-actions">
          {request.status === 'RESERVED' && <button className="primary-btn" onClick={() => updateRequest(request,'READY_FOR_COLLECTION')}>Mark ready for collection</button>}
          {request.status === 'READY_FOR_COLLECTION' && <button className="primary-btn" onClick={() => updateRequest(request,'FULFILLED')}>Confirm fulfilled</button>}
          {['RESERVED','READY_FOR_COLLECTION'].includes(request.status) && <button className="ghost-btn" onClick={() => updateRequest(request,'EXPIRED')}>Mark expired</button>}
        </div>
      </article>) : <p className="emergency-muted">Requests appear after an administrator assigns a matching reservation to this partner.</p>}
    </section>
  </div>;
}

export function AmbulanceRequestPage() {
  const settings = useLoad('/emergency/settings');
  const [refresh, setRefresh] = useState(0);
  const mine = useLoad('/emergency/requests/my', refresh);
  const [form, setForm] = useState({
    requesterName: '', contactPhone: '', pickupLocation: '', pickupLatitude: null,
    pickupLongitude: null, locationConsent: false, destinationHospital: '',
    emergencyType: 'MEDICAL_EMERGENCY', requestedCategory: 'ANY', numberOfPatients: 1, additionalInstructions: '',
  });
  const [shareCoordinates, setShareCoordinates] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const locate = () => {
    if (!navigator.geolocation) { setError('Location access is not available in this browser. Enter the pickup address instead.'); return; }
    setLocationBusy(true); setError('');
    navigator.geolocation.getCurrentPosition((position) => {
      update('pickupLatitude', position.coords.latitude);
      update('pickupLongitude', position.coords.longitude);
      setLocationBusy(false);
    }, () => {
      setLocationBusy(false);
      setError('Could not access location. You can enter the pickup address manually.');
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
  };
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError(''); setSuccess('');
    try {
      const request = await api.post('/emergency/requests/ambulance', {
        ...form,
        pickupLatitude: shareCoordinates ? form.pickupLatitude : null,
        pickupLongitude: shareCoordinates ? form.pickupLongitude : null,
        locationConsent: Boolean(shareCoordinates && form.pickupLatitude !== null),
        destinationHospital: form.destinationHospital.trim(),
        numberOfPatients: Number(form.numberOfPatients),
      });
      setSuccess(`Request ${request.request.id.slice(0, 8)} submitted. An administrator must coordinate with a verified provider; this is not an ambulance dispatch confirmation.`);
      setRefresh((value) => value + 1);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };
  const publicSettings = settings.data?.settings || {};
  return <div className="emergency-page">
    <header className="emergency-hero compact"><h1>Ambulance request</h1><p>Admin-assisted request coordination with verified providers.</p></header>
    <EmergencyNotice/>
    <div className="card emergency-contact">
      <h2>Configured dispatch contact</h2>
      {settings.loading ? <p>Loading configured contact…</p> : settings.error ? <p className="emergency-error">{settings.error}</p> :
        <ConfiguredPhone phone={publicSettings.ambulance_dispatch_phone} title="ambulance dispatch"/>}
    </div>
    <form className="card emergency-form" onSubmit={submit}>
      <h2>Request coordination</h2>
      <p className="emergency-muted">This creates a request for administrator review. It does not automatically contact a provider or dispatch a vehicle.</p>
      <div className="emergency-form-grid">
        <label>Requester name<input required minLength={2} maxLength={100} value={form.requesterName} onChange={(event) => update('requesterName', event.target.value)}/></label>
        <label>Contact phone<input type="tel" required maxLength={18} value={form.contactPhone} onChange={(event) => update('contactPhone', event.target.value)}/></label>
        <label className="emergency-wide">Pickup address / landmark<input required minLength={5} maxLength={300} value={form.pickupLocation} onChange={(event) => update('pickupLocation', event.target.value)}/></label>
        <label>Request type<select value={form.emergencyType} onChange={(event) => update('emergencyType', event.target.value)}>{emergencyTypes.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
        <label>Requested vehicle category<select value={form.requestedCategory} onChange={(event) => update('requestedCategory', event.target.value)}>{vehicleCategories.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
        <label>Number of patients<input type="number" min="1" max="10" value={form.numberOfPatients} onChange={(event) => update('numberOfPatients', event.target.value)}/></label>
        <label>Destination hospital (optional)<input maxLength={160} value={form.destinationHospital} onChange={(event) => update('destinationHospital', event.target.value)}/></label>
      </div>
      <button className="ghost-btn" type="button" disabled={locationBusy} onClick={locate}>{locationBusy ? 'Getting location…' : 'Use current location'}</button>
      {form.pickupLatitude !== null && <p className="emergency-muted">Current coordinates are available in this form only. They are not sent unless you explicitly consent below.</p>}
      <label className="emergency-check"><input type="checkbox" checked={shareCoordinates} disabled={form.pickupLatitude === null} onChange={(event) => setShareCoordinates(event.target.checked)}/> I consent to share these coordinates with authorized dispatch staff and an assigned verified provider for this request only.</label>
      <label>Instructions (do not enter unnecessary medical details)<textarea maxLength={1000} value={form.additionalInstructions} onChange={(event) => update('additionalInstructions', event.target.value)}/></label>
      {error && <p className="emergency-error" role="alert">{error}</p>}
      {success && <p className="emergency-success" role="status">{success}</p>}
      <button className="primary-btn" disabled={busy}>{busy ? 'Submitting…' : 'Submit coordination request'}</button>
    </form>
    <section className="emergency-section"><h2>My recent ambulance requests</h2>
      {mine.loading ? <p>Loading…</p> : mine.error ? <p className="emergency-error">{mine.error}</p> :
        (mine.data?.ambulanceRequests || []).length ? <RequestList requests={mine.data.ambulanceRequests} kind="AMBULANCE" onChanged={() => setRefresh((value) => value + 1)}/> :
          <p className="emergency-muted">You have not submitted an ambulance coordination request.</p>}
    </section>
  </div>;
}

function RequestList({ requests, kind, onChanged }) {
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const cancel = async (request) => {
    setBusyId(request.id); setError('');
    try {
      await api.patch(`/emergency/${kind === 'BLOOD' ? 'blood' : 'ambulance'}/requests/${request.id}/status`, { status: 'CANCELLED' });
      onChanged();
    } catch (cancelError) { setError(cancelError.message); }
    finally { setBusyId(''); }
  };
  const canCancel = (status) => kind === 'BLOOD'
    ? ['REQUESTED','UNDER_REVIEW','AVAILABILITY_CONFIRMED','RESERVED','READY_FOR_COLLECTION'].includes(status)
    : ['REQUESTED','DISPATCH_PENDING','AMBULANCE_ASSIGNED'].includes(status);
  return <div className="emergency-request-list">
    {error && <p className="emergency-error" role="alert">{error}</p>}
    {requests.map((request) => <article className="card emergency-request-card" key={request.id}>
      <div className="emergency-request-header"><div><b>{kind === 'BLOOD' ? `${request.blood_group} · ${componentLabel(request.component_type)}` : label(request.emergency_type)}</b><small>Request {request.id.slice(0, 8)} · {new Date(request.created_at).toLocaleString()}</small></div><span className={`emergency-status ${request.status.toLowerCase()}`}>{label(request.status)}</span></div>
      <p>{kind === 'BLOOD' ? `${request.units_required} unit(s) · ${request.hospital_name} · required ${new Date(request.required_at).toLocaleString()}` : `${request.pickup_location}${request.destination_hospital ? ` · destination: ${request.destination_hospital}` : ''}`}</p>
      {request.status === 'AMBULANCE_ASSIGNED' && <p className="emergency-muted">A provider is assigned, but dispatch is not confirmed until the provider accepts.</p>}
      {request.status === 'EN_ROUTE' && <p className="emergency-muted">An authorized provider reported en route. Live map tracking is not available.</p>}
      {request.assignedProvider && <p>Provider: {request.assignedProvider.name} · <a href={`tel:${request.assignedProvider.contact_phone.replace(/[^\d+]/g, '')}`}>{request.assignedProvider.contact_phone}</a>{request.assignedVehicle && ` · ${vehicleCategoryName(request.assignedVehicle.category)} · ${request.assignedVehicle.vehicle_registration}`}</p>}
      {request.estimated_arrival_at && <small>Provider-reported estimate: {new Date(request.estimated_arrival_at).toLocaleString()}</small>}
      {request.pickup_latitude !== null && request.pickup_longitude !== null && <a className="emergency-map-link" href={`https://www.google.com/maps?q=${encodeURIComponent(`${request.pickup_latitude},${request.pickup_longitude}`)}`} target="_blank" rel="noreferrer">Open pickup coordinates in Maps</a>}
      {request.history?.length > 0 && <details><summary>Status history</summary><ol>{request.history.map((item, index) => <li key={`${item.created_at}-${index}`}>{label(item.new_status)} · {new Date(item.created_at).toLocaleString()}{item.note && <small>{item.note}</small>}</li>)}</ol></details>}
      {canCancel(request.status) && <button className="ghost-btn" disabled={busyId === request.id} onClick={() => cancel(request)}>{busyId === request.id ? 'Cancelling…' : 'Cancel request'}</button>}
    </article>)}
  </div>;
}

export function MyEmergencyRequests() {
  const [refresh, setRefresh] = useState(0);
  const result = useLoad('/emergency/requests/my', refresh);
  if (result.loading) return <p className="emergency-muted">Loading your requests…</p>;
  if (result.error) return <p className="emergency-error" role="alert">{result.error}</p>;
  const requests = result.data?.bloodRequests || [];
  const ambulances = result.data?.ambulanceRequests || [];
  return <div className="emergency-page">
    <header className="emergency-hero compact"><h1>My emergency requests</h1><p>Only requests created by your signed-in account appear here.</p></header>
    <EmergencyNotice/>
    <section className="emergency-section"><h2>Blood requests</h2>{requests.length ? <RequestList requests={requests} kind="BLOOD" onChanged={() => setRefresh((value) => value + 1)}/> : <p className="emergency-muted">No blood requests.</p>}</section>
    <section className="emergency-section"><h2>Ambulance requests</h2>{ambulances.length ? <RequestList requests={ambulances} kind="AMBULANCE" onChanged={() => setRefresh((value) => value + 1)}/> : <p className="emergency-muted">No ambulance requests.</p>}</section>
  </div>;
}

export function AmbulanceProviderPanel() {
  const [refresh, setRefresh] = useState(0);
  const result = useLoad('/emergency/ambulance/provider/requests', refresh);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [arrivalTimes, setArrivalTimes] = useState({});
  const transition = async (request, status) => {
    setBusyId(request.id); setError('');
    try {
      await api.patch(`/emergency/ambulance/requests/${request.id}/status`, {
        status,
        ...(status === 'ACCEPTED' && arrivalTimes[request.id]
          ? { estimatedArrivalAt: new Date(arrivalTimes[request.id]).toISOString() }
          : {}),
        ...(status === 'REJECTED' ? { reason: 'Provider declined after review' } : {}),
      });
      setRefresh((value) => value + 1);
    } catch (transitionError) { setError(transitionError.message); }
    finally { setBusyId(''); }
  };
  return <div className="emergency-page">
    <header className="emergency-hero compact"><h1>Verified provider panel</h1><p>Only requests assigned to the verified provider linked to your account are shown.</p></header>
    <EmergencyNotice/>
    {error && <p className="emergency-error" role="alert">{error}</p>}
    {result.loading ? <p>Loading assigned requests…</p> : result.error ? <p className="emergency-error">{result.error}</p> :
      result.data.requests.length ? result.data.requests.map((request) => <article className="card emergency-request-card" key={request.id}>
        <div className="emergency-request-header"><b>{label(request.emergency_type)} · {request.number_of_patients} patient(s)</b><span className="emergency-status">{label(request.status)}</span></div>
        <p>Pickup: {request.pickup_location}</p>{request.destination_hospital && <p>Destination: {request.destination_hospital}</p>}
        <p>Contact: <a href={`tel:${request.contact_phone.replace(/[^\d+]/g, '')}`}>{request.contact_phone}</a></p>
        {request.ambulance_vehicles && <p>Assigned vehicle: {vehicleCategoryName(request.ambulance_vehicles.category)} · {request.ambulance_vehicles.vehicle_registration}</p>}
        {request.pickup_latitude !== null && request.pickup_longitude !== null && <a className="emergency-map-link" href={`https://www.google.com/maps?q=${encodeURIComponent(`${request.pickup_latitude},${request.pickup_longitude}`)}`} target="_blank" rel="noreferrer">Open pickup coordinates in Maps</a>}
        <div className="emergency-actions">
          {request.status === 'AMBULANCE_ASSIGNED' && <><label>Estimated arrival (optional)<input type="datetime-local" value={arrivalTimes[request.id] || ''} onChange={(event) => setArrivalTimes((old) => ({ ...old, [request.id]: event.target.value }))}/></label><button className="primary-btn" disabled={busyId === request.id} onClick={() => transition(request,'ACCEPTED')}>Accept request</button><button className="ghost-btn" disabled={busyId === request.id} onClick={() => transition(request,'REJECTED')}>Decline</button></>}
          {request.status === 'ACCEPTED' && <button className="primary-btn" disabled={busyId === request.id} onClick={() => transition(request,'EN_ROUTE')}>Confirm en route</button>}
          {request.status === 'EN_ROUTE' && <button className="primary-btn" disabled={busyId === request.id} onClick={() => transition(request,'ARRIVED')}>Confirm arrival</button>}
          {request.status === 'ARRIVED' && <button className="primary-btn" disabled={busyId === request.id} onClick={() => transition(request,'PATIENT_PICKED_UP')}>Confirm pickup</button>}
          {request.status === 'PATIENT_PICKED_UP' && <button className="primary-btn" disabled={busyId === request.id} onClick={() => transition(request,'COMPLETED')}>Complete request</button>}
        </div>
      </article>) : <p className="emergency-muted">No ambulance requests are currently assigned to this verified provider.</p>}
  </div>;
}

function AdminSettings() {
  const [refresh, setRefresh] = useState(0);
  const result = useLoad('/admin/emergency/settings', refresh);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const values = Object.fromEntries((result.data?.settings || []).map((setting) => [setting.key, setting.value]));
  const save = async (key, value) => {
    setBusy(key); setError('');
    try { await api.patch('/admin/emergency/settings', { key, value }); setRefresh((old) => old + 1); }
    catch (saveError) { setError(saveError.message); }
    finally { setBusy(''); }
  };
  return <section className="emergency-admin-section">
    <h2>Verified emergency contacts</h2>
    <p className="emergency-muted">Enter only phone numbers that your organization has independently verified and is authorized to publish. Empty values remain unconfigured.</p>
    {error && <p className="emergency-error">{error}</p>}
    {result.loading ? <p>Loading…</p> : result.error ? <p className="emergency-error">{result.error}</p> :
      [['emergency_services_phone','Emergency services'],['blood_bank_contact_phone','Blood bank contact'],['ambulance_dispatch_phone','Ambulance dispatch']].map(([key,title]) =>
        <SettingRow key={key} settingKey={key} title={title} initialValue={values[key] || ''} busy={busy === key} onSave={save}/>)}
  </section>;
}

function SettingRow({ settingKey, title, initialValue, busy, onSave }) {
  const [value, setValue] = useState(initialValue);
  useEffect(() => setValue(initialValue), [initialValue]);
  return <form className="card emergency-admin-row" onSubmit={(event) => { event.preventDefault(); onSave(settingKey, value.trim()); }}>
    <label>{title}<input type="tel" maxLength={18} value={value} onChange={(event) => setValue(event.target.value)} placeholder="Not configured"/></label>
    <button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : 'Save contact'}</button>
  </form>;
}

function AdminPartnerPanel({ refresh, onChanged }) {
  const result = useLoad('/admin/emergency/blood/partners', refresh);
  const [form, setForm] = useState({ name: '', partnerType: 'BLOOD_BANK', authorizedUserId: '', contactName: '', contactPhone: '', address: '', serviceArea: 'Ambernath', adminNotes: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const create = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await api.post('/admin/emergency/blood/partners', { ...form, authorizedUserId: form.authorizedUserId || null });
      setForm({ name: '', partnerType: 'BLOOD_BANK', authorizedUserId: '', contactName: '', contactPhone: '', address: '', serviceArea: 'Ambernath', adminNotes: '' });
      onChanged();
    } catch (createError) { setError(createError.message); }
    finally { setBusy(false); }
  };
  const moderate = async (partner, verificationStatus) => {
    setError('');
    try { await api.patch(`/admin/emergency/blood/partners/${partner.id}/verification`, { verificationStatus }); onChanged(); }
    catch (moderateError) { setError(moderateError.message); }
  };
  return <section className="emergency-admin-section">
    <h2>Blood-bank partner onboarding</h2>
    {error && <p className="emergency-error">{error}</p>}
    {result.loading ? <p>Loading…</p> : result.error ? <p className="emergency-error">{result.error}</p> : result.data.partners.map((partner) =>
      <article className="card emergency-admin-row" key={partner.id}><div><b>{partner.name}</b><p>{partner.partner_type} · {partner.contact_phone} · {partner.address}</p><small>{partner.verification_status} · {partner.is_active ? 'Public/active' : 'Inactive'} · account {partner.authorized_user_id || 'not linked'}</small></div><div className="emergency-actions">{partner.verification_status !== 'VERIFIED' && <button className="primary-btn" onClick={() => moderate(partner,'VERIFIED')}>Verify</button>}{partner.verification_status !== 'SUSPENDED' && <button className="ghost-btn" onClick={() => moderate(partner,'SUSPENDED')}>Suspend</button>}</div></article>)}
    <form className="card emergency-form" onSubmit={create}><h3>Add partner for verification</h3>
      <label>Partner name<input required minLength={2} maxLength={160} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}/></label>
      <div className="emergency-form-grid"><label>Type<select value={form.partnerType} onChange={(event) => setForm({ ...form, partnerType: event.target.value })}><option value="BLOOD_BANK">Blood bank</option><option value="HOSPITAL">Hospital</option><option value="CLINIC">Clinic</option></select></label>
        <label>Authorized account UUID (optional)<input value={form.authorizedUserId} onChange={(event) => setForm({ ...form, authorizedUserId: event.target.value })}/></label>
        <label>Contact person<input maxLength={100} value={form.contactName} onChange={(event) => setForm({ ...form, contactName: event.target.value })}/></label>
        <label>Contact phone<input required type="tel" value={form.contactPhone} onChange={(event) => setForm({ ...form, contactPhone: event.target.value })}/></label>
        <label>Service area<input required value={form.serviceArea} onChange={(event) => setForm({ ...form, serviceArea: event.target.value })}/></label>
        <label>Address<input required minLength={5} maxLength={300} value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })}/></label>
      </div><button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : 'Add pending partner'}</button>
    </form>
  </section>;
}

function AdminInventoryPanel({ refresh, onChanged }) {
  const partners = useLoad('/admin/emergency/blood/partners', refresh);
  const inventory = useLoad('/admin/emergency/blood/inventory', refresh);
  const activePartners = (partners.data?.partners || []).filter((partner) => partner.is_active && partner.verification_status === 'VERIFIED');
  const [form, setForm] = useState({ partnerId: '', bloodGroup: 'O+', componentType: 'PRBC', componentLabel: '', availableUnits: 1, expiryDate: '', collectedAt: '', storageFacility: '', status: 'AVAILABLE', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!form.partnerId && activePartners.length) setForm((old) => ({ ...old, partnerId: activePartners[0].id }));
  }, [activePartners, form.partnerId]);
  const save = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await api.post('/admin/emergency/blood/inventory', {
        ...form, availableUnits: Number(form.availableUnits), collectedAt: form.collectedAt ? new Date(form.collectedAt).toISOString() : null,
      });
      setForm((old) => ({ ...old, availableUnits: 1, expiryDate: '', collectedAt: '', storageFacility: '', note: '' }));
      onChanged();
    } catch (saveError) { setError(saveError.message); }
    finally { setBusy(false); }
  };
  return <section className="emergency-admin-section">
    <h2>Verified blood inventory</h2>
    {error && <p className="emergency-error">{error}</p>}
    {inventory.loading ? <p>Loading…</p> : inventory.error ? <p className="emergency-error">{inventory.error}</p> : inventory.data.inventory.map((item) =>
      <article className="card emergency-admin-row" key={item.id}><div><b>{item.blood_group} · {componentLabel(item.component_type)} · {item.available_units - item.reserved_units} unreserved</b><p>{item.blood_bank_partners?.name} · expires {item.expiry_date} · {item.storage_facility}</p><small>{item.status} · last verified {new Date(item.last_verified_at).toLocaleString()}</small></div></article>)}
    <form className="card emergency-form" onSubmit={save}><h3>Record verified stock</h3>
      {!activePartners.length && <p className="emergency-unconfigured">Verify and activate a blood-bank partner before entering stock.</p>}
      <div className="emergency-form-grid">
        <label>Verified partner<select required value={form.partnerId} onChange={(event) => setForm({ ...form, partnerId: event.target.value })}><option value="">Select</option>{activePartners.map((partner) => <option key={partner.id} value={partner.id}>{partner.name}</option>)}</select></label>
        <label>Blood group<select value={form.bloodGroup} onChange={(event) => setForm({ ...form, bloodGroup: event.target.value })}>{bloodGroups.map((group) => <option key={group}>{group}</option>)}</select></label>
        <label>Component<select value={form.componentType} onChange={(event) => setForm({ ...form, componentType: event.target.value })}>{components.map(([key,text]) => <option key={key} value={key}>{text}</option>)}</select></label>
        <label>Component details<input maxLength={100} value={form.componentLabel} onChange={(event) => setForm({ ...form, componentLabel: event.target.value })}/></label>
        <label>Total units<input type="number" min="0" max="10000" required value={form.availableUnits} onChange={(event) => setForm({ ...form, availableUnits: event.target.value })}/></label>
        <label>Expiry date<input type="date" required value={form.expiryDate} onChange={(event) => setForm({ ...form, expiryDate: event.target.value })}/></label>
        <label>Collected at (optional)<input type="datetime-local" value={form.collectedAt} onChange={(event) => setForm({ ...form, collectedAt: event.target.value })}/></label>
        <label>Storage facility<input required minLength={2} maxLength={200} value={form.storageFacility} onChange={(event) => setForm({ ...form, storageFacility: event.target.value })}/></label>
        <label>Stock state<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="AVAILABLE">Available</option><option value="LOW_STOCK">Low stock</option><option value="QUARANTINED">Quarantined — not public</option></select></label>
      </div>
      <label>Verification note<input maxLength={500} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })}/></label>
      <button className="primary-btn" disabled={busy || !activePartners.length}>{busy ? 'Saving…' : 'Record verified inventory'}</button>
    </form>
  </section>;
}

function AdminAmbulancePanel({ refresh, onChanged }) {
  const requests = useLoad('/admin/emergency/ambulance/requests', refresh);
  const providers = useLoad('/admin/emergency/ambulance/providers', refresh);
  const [form, setForm] = useState({ name: '', authorizedUserId: '', contactPhone: '', serviceArea: 'Ambernath', adminNotes: '' });
  const [vehicle, setVehicle] = useState({ providerId: '', category: 'BLS', categoryLabel: '', vehicleRegistration: '', availabilityStatus: 'UNAVAILABLE' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const verifiedProviders = (providers.data?.providers || []).filter((provider) => provider.is_active && provider.verification_status === 'VERIFIED');
  useEffect(() => {
    if (!vehicle.providerId && verifiedProviders.length) setVehicle((old) => ({ ...old, providerId: verifiedProviders[0].id }));
  }, [verifiedProviders, vehicle.providerId]);
  const createProvider = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await api.post('/admin/emergency/ambulance/providers', { ...form, authorizedUserId: form.authorizedUserId || null });
      setForm({ name: '', authorizedUserId: '', contactPhone: '', serviceArea: 'Ambernath', adminNotes: '' });
      onChanged();
    } catch (saveError) { setError(saveError.message); }
    finally { setBusy(false); }
  };
  const addVehicle = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await api.post(`/admin/emergency/ambulance/providers/${vehicle.providerId}/vehicles`, vehicle);
      setVehicle((old) => ({ ...old, categoryLabel: '', vehicleRegistration: '', availabilityStatus: 'UNAVAILABLE' }));
      onChanged();
    } catch (saveError) { setError(saveError.message); }
    finally { setBusy(false); }
  };
  const verify = async (provider, verificationStatus) => {
    setError('');
    try { await api.patch(`/admin/emergency/ambulance/providers/${provider.id}/verification`, { verificationStatus }); onChanged(); }
    catch (saveError) { setError(saveError.message); }
  };
  const setStatus = async (request, status) => {
    setError('');
    try { await api.patch(`/admin/emergency/ambulance/requests/${request.id}/status`, { status, reason: status === 'REJECTED' ? 'Admin rejected after review' : '' }); onChanged(); }
    catch (saveError) { setError(saveError.message); }
  };
  const assign = async (request) => {
    setError('');
    const candidates = verifiedProviders.flatMap((provider) => (provider.ambulance_vehicles || []).filter((item) =>
      item.availability_status === 'AVAILABLE' && item.is_active &&
      (request.requested_category === 'ANY' || item.category === request.requested_category))
      .map((item) => ({ providerId: provider.id, vehicleId: item.id })));
    if (!candidates.length) { setError('No verified, active provider has a category-matching available vehicle.'); return; }
    try { await api.post(`/admin/emergency/ambulance/requests/${request.id}/assign`, candidates[0]); onChanged(); }
    catch (saveError) { setError(saveError.message); }
  };
  return <section className="emergency-admin-section">
    <h2>Ambulance requests and provider coordination</h2>
    <p className="emergency-muted">Assignment only means a verified provider was selected. Do not mark accepted or en route; the linked provider account must confirm those states.</p>
    {error && <p className="emergency-error" role="alert">{error}</p>}
    {requests.loading || providers.loading ? <p>Loading…</p> : requests.error ? <p className="emergency-error">{requests.error}</p> : providers.error ? <p className="emergency-error">{providers.error}</p> :
      requests.data.requests.map((request) => <article className="card emergency-admin-row" key={request.id}>
        <div><b>{label(request.emergency_type)} · {request.number_of_patients} patient(s) · {label(request.status)}</b><p>{request.requester_name} · {request.contact_phone}</p><p>Requested vehicle: {vehicleCategoryName(request.requested_category)}</p><p>Pickup: {request.pickup_location}{request.destination_hospital ? ` · Destination: ${request.destination_hospital}` : ''}</p>
          {request.pickup_latitude !== null && request.pickup_longitude !== null && <a className="emergency-map-link" href={`https://www.google.com/maps?q=${encodeURIComponent(`${request.pickup_latitude},${request.pickup_longitude}`)}`} target="_blank" rel="noreferrer">Open consented pickup coordinates</a>}
          {request.ambulance_providers && <small>Provider: {request.ambulance_providers.name} · vehicle: {request.ambulance_vehicles?.vehicle_registration || '—'}</small>}
        </div>
        <div className="emergency-actions">
          {request.status === 'REQUESTED' && <button className="primary-btn" onClick={() => setStatus(request,'DISPATCH_PENDING')}>Review for dispatch</button>}
          {['REQUESTED','DISPATCH_PENDING'].includes(request.status) && <button className="ghost-btn" onClick={() => setStatus(request,'REJECTED')}>Reject</button>}
          {['REQUESTED','DISPATCH_PENDING'].includes(request.status) && <button className="primary-btn" onClick={() => assign(request)}>Assign verified vehicle</button>}
        </div>
      </article>)}
    <div className="emergency-admin-two">
      <form className="card emergency-form" onSubmit={createProvider}><h3>Register provider for verification</h3>
        <label>Provider name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}/></label>
        <label>Authorized business-owner account UUID<input required value={form.authorizedUserId} onChange={(event) => setForm({ ...form, authorizedUserId: event.target.value })}/></label>
        <label>Verified provider contact phone<input required type="tel" value={form.contactPhone} onChange={(event) => setForm({ ...form, contactPhone: event.target.value })}/></label>
        <label>Service area<input required value={form.serviceArea} onChange={(event) => setForm({ ...form, serviceArea: event.target.value })}/></label>
        <button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : 'Add pending provider'}</button>
      </form>
      <form className="card emergency-form" onSubmit={addVehicle}><h3>Register verified vehicle</h3>
        <label>Verified provider<select required value={vehicle.providerId} onChange={(event) => setVehicle({ ...vehicle, providerId: event.target.value })}><option value="">Select</option>{verifiedProviders.map((provider) => <option value={provider.id} key={provider.id}>{provider.name}</option>)}</select></label>
        <label>Vehicle category<select value={vehicle.category} onChange={(event) => setVehicle({ ...vehicle, category: event.target.value })}>{vehicleCategories.filter(([key]) => key !== 'ANY').map(([key,text]) => <option key={key} value={key}>{text}</option>)}</select></label>
        <label>Category details<input value={vehicle.categoryLabel} onChange={(event) => setVehicle({ ...vehicle, categoryLabel: event.target.value })}/></label>
        <label>Registration<input required value={vehicle.vehicleRegistration} onChange={(event) => setVehicle({ ...vehicle, vehicleRegistration: event.target.value })}/></label>
        <label>Availability<select value={vehicle.availabilityStatus} onChange={(event) => setVehicle({ ...vehicle, availabilityStatus: event.target.value })}><option value="UNAVAILABLE">Unavailable</option><option value="AVAILABLE">Confirmed available</option><option value="MAINTENANCE">Maintenance</option></select></label>
        <button className="primary-btn" disabled={busy || !verifiedProviders.length}>{busy ? 'Saving…' : 'Register vehicle'}</button>
      </form>
    </div>
    <div className="emergency-admin-section">{providers.data?.providers?.map((provider) =>
      <article className="card emergency-admin-row" key={provider.id}><div><b>{provider.name}</b><p>{provider.contact_phone} · {provider.service_area} · linked account {provider.authorized_user_id || '—'}</p><small>{provider.verification_status} · {(provider.ambulance_vehicles || []).length} vehicle(s)</small></div>
        {provider.verification_status !== 'VERIFIED' && <button className="primary-btn" onClick={() => verify(provider,'VERIFIED')}>Verify provider</button>}
        {provider.verification_status !== 'SUSPENDED' && <button className="ghost-btn" onClick={() => verify(provider,'SUSPENDED')}>Suspend</button>}
      </article>)}</div>
  </section>;
}

function AdminBloodRequests({ refresh, onChanged }) {
  const result = useLoad('/admin/emergency/blood/requests', refresh);
  const inventory = useLoad('/admin/emergency/blood/inventory', refresh);
  const [error, setError] = useState('');
  const action = async (request, status) => {
    setError('');
    try { await api.patch(`/admin/emergency/blood/requests/${request.id}/status`, { status, reason: status === 'REJECTED' ? 'Admin rejected after review' : '' }); onChanged(); }
    catch (actionError) { setError(actionError.message); }
  };
  const reserve = async (request, inventoryId) => {
    if (!inventoryId) { setError('Select a matching verified inventory lot before reserving.'); return; }
    setError('');
    try { await api.post(`/admin/emergency/blood/requests/${request.id}/reserve`, { inventoryId }); onChanged(); }
    catch (actionError) { setError(actionError.message); }
  };
  if (result.loading || inventory.loading) return <p>Loading blood requests…</p>;
  if (result.error) return <p className="emergency-error">{result.error}</p>;
  if (inventory.error) return <p className="emergency-error">{inventory.error}</p>;
  const eligible = (request) => inventory.data.inventory.filter((item) =>
    item.blood_group === request.blood_group && item.component_type === request.component_type &&
    item.expiry_date > new Date().toISOString().slice(0,10) &&
    new Date(item.last_verified_at).getTime() >= Date.now() - 24 * 60 * 60 * 1000 &&
    ['AVAILABLE','LOW_STOCK','RESERVED'].includes(item.status) &&
    item.blood_bank_partners?.is_active && item.blood_bank_partners?.verification_status === 'VERIFIED' &&
    item.available_units - item.reserved_units >= request.units_required);
  return <section className="emergency-admin-section"><h2>Blood requests</h2>{error && <p className="emergency-error">{error}</p>}
    {result.data.requests.length ? result.data.requests.map((request) => <article className="card emergency-admin-row" key={request.id}>
      <div><b>{request.blood_group} · {componentLabel(request.component_type)} · {request.units_required} unit(s) · {request.status}</b>
        <p>{request.request_reference_name} · {request.hospital_name}, {request.hospital_location}</p>
        <p>{request.contact_phone} · required {new Date(request.required_at).toLocaleString()} · {request.urgency}</p>
        {request.partner_id && <small>Partner: {request.blood_bank_partners?.name || 'verified partner'}</small>}
      </div>
      <div className="emergency-actions">
        {request.status === 'REQUESTED' && <button className="primary-btn" onClick={() => action(request,'UNDER_REVIEW')}>Start review</button>}
        {request.status === 'UNDER_REVIEW' && <button className="primary-btn" onClick={() => action(request,'AVAILABILITY_CONFIRMED')}>Confirm availability</button>}
        {request.status === 'AVAILABILITY_CONFIRMED' && <label>Matching fresh lot<select defaultValue="" onChange={(event) => { if (event.target.value) reserve(request,event.target.value); }}><option value="">Select lot</option>{eligible(request).map((item) => <option key={item.id} value={item.id}>{item.blood_bank_partners?.name} · {item.available_units - item.reserved_units} available · expires {item.expiry_date}</option>)}</select></label>}
        {request.status === 'RESERVED' && <button className="primary-btn" onClick={() => action(request,'READY_FOR_COLLECTION')}>Mark ready for collection</button>}
        {request.status === 'READY_FOR_COLLECTION' && <button className="primary-btn" onClick={() => action(request,'FULFILLED')}>Confirm partner reports fulfilled</button>}
        {['RESERVED','READY_FOR_COLLECTION'].includes(request.status) && <button className="ghost-btn" onClick={() => action(request,'EXPIRED')}>Mark expired</button>}
        {['REQUESTED','UNDER_REVIEW','AVAILABILITY_CONFIRMED','RESERVED','READY_FOR_COLLECTION'].includes(request.status) && <button className="ghost-btn" onClick={() => action(request,'CANCELLED')}>Cancel</button>}
        {['REQUESTED','UNDER_REVIEW','AVAILABILITY_CONFIRMED'].includes(request.status) && <button className="ghost-btn" onClick={() => action(request,'REJECTED')}>Reject</button>}
      </div>
    </article>) : <p className="emergency-muted">No blood requests have been submitted.</p>}
  </section>;
}

export function EmergencyAdmin() {
  const [tab, setTab] = useState('blood-requests');
  const [refresh, setRefresh] = useState(0);
  const tabs = [['blood-requests','Blood requests'],['inventory','Inventory'],['partners','Blood partners'],['ambulance','Ambulance'],['settings','Contacts']];
  const changed = () => setRefresh((value) => value + 1);
  return <div className="emergency-page">
    <header className="emergency-hero compact"><h1>Emergency services administration</h1><p>All stock, partners, providers, vehicle states, and status changes must be verified by authorized staff.</p></header>
    <EmergencyNotice/>
    <div className="chip-row admin-tabs">{tabs.map(([key,title]) => <button key={key} className={`chip ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}>{title}</button>)}</div>
    {tab === 'blood-requests' && <AdminBloodRequests refresh={refresh} onChanged={changed}/>}
    {tab === 'inventory' && <AdminInventoryPanel refresh={refresh} onChanged={changed}/>}
    {tab === 'partners' && <AdminPartnerPanel refresh={refresh} onChanged={changed}/>}
    {tab === 'ambulance' && <AdminAmbulancePanel refresh={refresh} onChanged={changed}/>}
    {tab === 'settings' && <AdminSettings/>}
  </div>;
}
