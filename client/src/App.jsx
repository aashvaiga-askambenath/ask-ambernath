import { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, BadgeCheck, Bell, Briefcase, Building2, ChevronRight, Clock3, Droplets, Eye, EyeOff, Heart, HeartPulse, Home,
  LockKeyhole, MapPin, Package, Phone, Plus, Search, Share2, ShieldCheck, SlidersHorizontal, Store,
  Trash2, User, Wrench, X, Newspaper,
} from 'lucide-react';
import {
  Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams,
} from 'react-router-dom';
import { api, supabase } from './api';
import { useAuth } from './AuthContext';
import { orderEntryPath } from './orderNavigation.mjs';
import { orderActionLabel } from './orderActions.mjs';
import { AdminNews, MyNews, NewsDetail, NewsHome, NewsUpload } from './News.jsx';
import { AmbulanceProviderPanel, AmbulanceRequestPage, BloodPartnerPanel, BloodRequestPage, EmergencyAdmin, EmergencyHome, MyEmergencyRequests } from './Emergency.jsx';
import './account.css';

const ToastContext = createContext(() => {});
const roleNames = { customer: 'Customer', business_owner: 'Business owner', admin: 'Administrator', super_admin: 'Super admin' };
const areas = ['Ambernath East', 'Ambernath West', 'Ambernath MIDC', 'Ambernath'];
const money = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN')}`;

function ToastProvider({ children }) {
  const [toast, setToast] = useState(null);
  const showToast = (message, tone = 'success') => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), 3600);
  };
  return <ToastContext.Provider value={showToast}>{children}{toast && <div className={`toast ${toast.tone}`} role="status" aria-live="polite">{toast.message}</div>}</ToastContext.Provider>;
}
const useToast = () => useContext(ToastContext);

function useLoad(url, refresh = 0) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  useEffect(() => {
    let current = true;
    setState((old) => ({ ...old, loading: true, error: '' }));
    api.get(url).then((data) => {
      if (current) setState({ data, error: '', loading: false });
    }).catch((error) => {
      if (current) setState({ data: null, error: error.message, loading: false });
    });
    return () => { current = false; };
  }, [url, refresh]);
  return state;
}

function Shell({ children, pageClass = '', shellClass = '' }) {
  const { user } = useAuth();
  return <div className={`app-wrap ${shellClass}`}>
    <header className="topbar">
      <Link to="/" className="brand" aria-label="Ask Ambernath home"><img className="brand-logo" src="/ask-ambernath-logo-transparent.png" alt=""/><span>Ask <b>Ambernath</b></span></Link>
      <div className="top-actions">
        {user ? <Link className="mini-user" to="/account">{user.name?.split(' ')[0] || 'Account'}</Link> : <Link className="ghost-btn" to="/auth">Sign in</Link>}
        <Link className="icon-btn" to={user ? '/account/notifications' : '/account'} aria-label="Account and notifications"><Bell size={18}/></Link>
      </div>
    </header>
    <main className={`page ${pageClass}`}>{children}</main>
    <nav className="bottom-nav" aria-label="Main navigation">
      <NavLink to="/" end><Home size={19}/><span>Home</span></NavLink>
      <NavLink to="/explore"><Search size={19}/><span>Explore</span></NavLink>
      <NavLink to="/jobs"><Briefcase size={19}/><span>Jobs</span></NavLink>
      <NavLink to="/news"><Newspaper size={19}/><span>News</span></NavLink>
      <NavLink to="/emergency"><HeartPulse size={19}/><span>Emergency</span></NavLink>
      <NavLink to="/ask"><span className="ask-pill">✦</span><span>Ask</span></NavLink>
      <NavLink to="/orders"><Package size={19}/><span>Orders</span></NavLink>
      <NavLink to="/account"><User size={19}/><span>Account</span></NavLink>
    </nav>
  </div>;
}

function Require({ roles, children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Shell><Loading/></Shell>;
  if (!user) {
    const params = new URLSearchParams({
      mode: 'signup',
      next: `${location.pathname}${location.search}`,
    });
    if (roles?.includes('business_owner')) params.set('role', 'business_owner');
    return <Navigate to={`/auth?${params.toString()}`} replace/>;
  }
  if (roles && !roles.includes(user.role)) return <Shell><EmptyState title="Access restricted" text="Your account does not have access to this area."/></Shell>;
  return children;
}

function Loading({ label = 'Loading…' }) {
  return <div className="loading-state" role="status"><span className="spinner"/>{label}</div>;
}

function ErrorState({ message, retry }) {
  return <div className="empty error-state"><div className="empty-icon"><X size={25}/></div><h3>We couldn’t load this</h3><p>{message}</p><button className="ghost-btn" onClick={retry || (() => window.location.reload())}>Try again</button></div>;
}

function EmptyState({ title, text, action }) {
  return <div className="empty"><div className="empty-icon"><Clock3 size={25}/></div><h3>{title}</h3><p>{text}</p>{action}</div>;
}

function PageHead({ title, text, action }) {
  return <div className="page-head"><div><h1>{title}</h1>{text && <p>{text}</p>}</div>{action}</div>;
}

function getNextPath(value) {
  if (!value?.startsWith('/') || value.startsWith('//')) return '/account';
  const destination = new URL(value, window.location.origin);
  return destination.origin === window.location.origin
    ? `${destination.pathname}${destination.search}${destination.hash}`
    : '/account';
}

function CategoryIcon({ category }) {
  if ((category || '').toLowerCase().includes('water')) return <Droplets size={23}/>;
  if ((category || '').toLowerCase().includes('home') || (category || '').toLowerCase().includes('plumb')) return <Wrench size={23}/>;
  return <Store size={23}/>;
}

const CATEGORY_PHOTOS = {
  water: '/category-photos/water-supply.webp',
  'home-services': '/category-photos/home-services.webp',
  electrician: '/category-photos/electrician.webp',
  'ac-technician': '/category-photos/ac-technician.jpg',
  food: '/category-photos/tiffin-food.webp',
  tuition: '/category-photos/tuition.webp',
  travel: '/category-photos/travel-transport.webp',
  salon: '/category-photos/salon-wellness.webp',
  bakery: '/category-photos/bakery-cakes.webp',
  events: '/category-photos/events-decoration.webp',
  workshops: '/category-photos/workshops-manufacturing.webp',
  other: '/category-photos/other-services.webp',
  photography: '/category-photos/photography.webp',
  'graphic-and-advertising': '/category-photos/graphic-design.webp',
};
const CATEGORY_PHOTO_FALLBACK = '/category-photos/other-services.webp';

function CategoryPhoto({ category }) {
  const [hasImageError, setHasImageError] = useState(false);
  const imageSrc = hasImageError
    ? CATEGORY_PHOTO_FALLBACK
    : CATEGORY_PHOTOS[category.slug] || CATEGORY_PHOTO_FALLBACK;

  return <img
    src={imageSrc}
    alt={`${category.name} services`}
    width="58"
    height="58"
    loading="lazy"
    decoding="async"
    onError={() => setHasImageError(true)}
  />;
}

function HomePage() {
  const categoriesState = useLoad('/categories');
  const businessesState = useLoad('/businesses?limit=6');
  return <Shell shellClass="home-shell">
    <section className="hero home-hero" aria-labelledby="home-hero-title">
      <div className="home-hero-copy">
        <h1 id="home-hero-title">
          <span>Shop Local</span>
          <span>Support Local</span>
          <span className="home-hero-accent">Grow Together <Heart size={23} aria-hidden="true"/></span>
        </h1>
        <p>Discover the best products, services &amp; local businesses from Ambernath – all in one place.</p>
      </div>
      <div className="home-hero-note" aria-hidden="true">
        <span>Local Business</span>
        <span>Local Growth</span>
        <Heart size={17}/>
      </div>
    </section>
    <section className="card overlap">
      <div className="section-head"><h2>Find what you need</h2><Link to="/explore">View all</Link></div>
      {categoriesState.loading ? <Loading label="Loading categories…"/> : categoriesState.error ? <ErrorState message={categoriesState.error}/> :
        categoriesState.data?.categories?.length ? <div className="cat-grid">{categoriesState.data.categories.slice(0, 8).map((category) =>
          <Link key={category.id} to={`/explore?cat=${encodeURIComponent(category.slug)}`} className="cat"><span><CategoryPhoto category={category}/></span><b>{category.name}</b></Link>)}</div> :
          <EmptyState title="New categories are on the way" text="We’re making room for more of Ambernath’s local businesses."/>}
    </section>
    <section className="section">
      <div className="section-head"><h2>Discover local businesses</h2><Link to="/explore">Explore all</Link></div>
      {businessesState.loading ? <Loading label="Finding local businesses…"/> : businessesState.error ? <ErrorState message={businessesState.error}/> :
        businessesState.data?.businesses?.length ? <div className="business-grid">{businessesState.data.businesses.map((business) => <BusinessCard key={business.id} business={business}/>)}</div> :
          <EmptyState title="A new local favourite starts here" text="There aren’t any businesses to feature just yet. Know a local provider? Invite them to join." action={<Link className="primary-btn" to="/list-business">List your business</Link>}/>}
    </section>
  </Shell>;
}

function BusinessCard({ business }) {
  return <Link to={`/business/${business.slug}`} className="biz-card">
    <div className="biz-icon">{business.logoUrl ? <img src={business.logoUrl} alt="" loading="lazy"/> : <CategoryIcon category={business.category}/>}</div>
    <div className="biz-main">
      <div className="biz-title"><h3>{business.name}</h3><span className={business.online ? 'online' : 'offline'}>{business.online ? 'OPEN' : 'CLOSED'}</span></div>
      <p>{business.tagline || business.category}</p>
      <div className="biz-meta"><span>{business.area}</span>{business.ratingCount > 0 && <span>★ {business.averageRating.toFixed(1)} ({business.ratingCount})</span>}{business.priceFrom > 0 && <span>From {money(business.priceFrom)}</span>}</div>
    </div>
  </Link>;
}

function Explore() {
  const [params, setParams] = useSearchParams();
  const paramsKey = params.toString();
  const [offset, setOffset] = useState(0);
  const [allBusinesses, setAllBusinesses] = useState([]);
  const url = `/businesses?limit=50&offset=${offset}${params.get('cat') ? `&category=${encodeURIComponent(params.get('cat'))}` : ''}${params.get('q') ? `&q=${encodeURIComponent(params.get('q'))}` : ''}${params.get('area') ? `&area=${encodeURIComponent(params.get('area'))}` : ''}${params.get('sort') ? `&sort=${encodeURIComponent(params.get('sort'))}` : ''}`;
  const result = useLoad(url);
  const categories = useLoad('/categories');
  const [query, setQuery] = useState(params.get('q') || '');
  const [area, setArea] = useState(params.get('area') || '');
  useEffect(() => { setOffset(0); setAllBusinesses([]); }, [paramsKey]);
  useEffect(() => {
    if (result.data?.businesses && result.data.offset === offset) {
      setAllBusinesses((current) => offset === 0 ? result.data.businesses : [...current, ...result.data.businesses]);
    }
  }, [result.data, offset]);
  const search = (event) => {
    event.preventDefault();
    setOffset(0);
    setAllBusinesses([]);
    const next = new URLSearchParams(params);
    query.trim() ? next.set('q', query.trim()) : next.delete('q');
    area ? next.set('area', area) : next.delete('area');
    setParams(next);
  };
  return <Shell>
    <PageHead title="Explore" text="Discover approved local services that are open now." action={<SlidersHorizontal size={22}/>} />
    <form className="filter-form card" onSubmit={search}>
      <label className="search-field"><Search size={18}/><input aria-label="Search businesses" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Business, service or area"/></label>
      <label className="sr-only" htmlFor="area-filter">Area</label><select id="area-filter" value={area} onChange={(event) => setArea(event.target.value)}><option value="">All Ambernath areas</option>{areas.map((item) => <option key={item}>{item}</option>)}</select>
      <label className="sr-only" htmlFor="sort-filter">Sort businesses</label><select id="sort-filter" value={params.get('sort') || 'relevance'} onChange={(event) => { const next = new URLSearchParams(params); next.set('sort', event.target.value); setParams(next); }}><option value="relevance">Relevance</option><option value="rating">Top rated</option><option value="price">Price</option></select>
      <button className="primary-btn" type="submit">Search</button>
    </form>
    <div className="chip-row">{[['', 'All'], ...(categories.data?.categories || []).map((item) => [item.slug, item.name])].map(([slug, name]) =>
      <button key={slug} className={`chip ${params.get('cat') === slug ? 'active' : ''}`} onClick={() => { const next = new URLSearchParams(params); slug ? next.set('cat', slug) : next.delete('cat'); setParams(next); }}>{name}</button>)}</div>
    {result.loading && offset === 0 ? <Loading label="Finding local businesses…"/> : result.error ? <ErrorState message={result.error}/> :
      allBusinesses.length ? <><div className="business-grid">{allBusinesses.map((business) => <BusinessCard key={business.id} business={business}/>)}</div>
        {allBusinesses.length < (result.data?.total || 0) && <button className="ghost-btn load-more" disabled={result.loading} onClick={() => setOffset(allBusinesses.length)}>{result.loading ? 'Loading…' : 'Load more businesses'}</button>}</> :
        <EmptyState title="No matching businesses" text="Try another keyword or area. Only approved, available businesses are shown."/>}
  </Shell>;
}

function Ask() {
  const [text, setText] = useState('');
  const [businesses, setBusinesses] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setError('');
    try {
      const result = await api.get(`/businesses?q=${encodeURIComponent(text.trim())}&sort=relevance`);
      setBusinesses(result.businesses);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <Shell>
    <PageHead title="Ask Ambernath ✦" text="Tell us what you need in simple words. We’ll search verified local services."/>
    <form className="ask-box" onSubmit={submit}>
      <label htmlFor="local-search">What can we help you find?</label>
      <textarea id="local-search" value={text} onChange={(event) => setText(event.target.value)} maxLength={120} placeholder="Example: I need 5 water cans today in Ambernath West"/>
      <div className="ask-footer"><span>{text.length}/120</span><button className="primary-btn" disabled={busy || !text.trim()}>{busy ? 'Searching…' : 'Find local help'}</button></div>
    </form>
    {error && <ErrorState message={error}/>}
    {businesses && <section className="section"><div className="section-head"><h2>Local matches</h2><span>{businesses.length} results</span></div>
      {businesses.length ? <div className="business-grid">{businesses.map((business) => <BusinessCard key={business.id} business={business}/>)}</div> :
        <EmptyState title="No close matches yet" text="Try a category such as water, tiffin, plumber, electrician, AC, tuition, travel or salon." action={<Link className="ghost-btn" to="/explore">Browse all services</Link>}/>}
    </section>}
  </Shell>;
}

function BusinessDetail() {
  const { slug } = useParams();
  const result = useLoad(`/businesses/${encodeURIComponent(slug)}`);
  const { user } = useAuth();
  const toast = useToast();
  const [saved, setSaved] = useState(false);
  const business = result.data?.business;
  useEffect(() => {
    if (user?.role !== 'customer' || !business) return;
    api.get('/favorites').then((data) => setSaved(data.businesses.some((item) => item.id === business.id))).catch(() => {});
  }, [business?.id, user?.id, user?.role]);
  const toggleFavorite = async () => {
    if (!user) return window.location.assign('/auth');
    try {
      if (saved) await api.delete(`/favorites/${business.id}`);
      else await api.post(`/favorites/${business.id}`, {});
      setSaved(!saved); toast(saved ? 'Removed from saved businesses' : 'Business saved');
    } catch (error) { toast(error.message, 'error'); }
  };
  const share = async () => {
    const shareData = { title: business.name, text: `${business.name} on Ask Ambernath`, url: window.location.href };
    try {
      if (navigator.share) await navigator.share(shareData);
      else { await navigator.clipboard.writeText(shareData.url); toast('Business link copied'); }
    } catch (error) { if (error.name !== 'AbortError') toast('Could not share this link', 'error'); }
  };
  if (result.loading) return <Shell><Loading/></Shell>;
  if (result.error) return <Shell><EmptyState title="Business unavailable" text={result.error} action={<Link className="ghost-btn" to="/explore">Back to Explore</Link>}/></Shell>;
  const whatsappDigits = business.whatsappPhone?.replace(/\D/g, '') || '';
  const whatsapp = whatsappDigits.length === 10 ? `91${whatsappDigits}` : whatsappDigits.startsWith('0') && whatsappDigits.length === 11 ? `91${whatsappDigits.slice(1)}` : whatsappDigits.length >= 11 && whatsappDigits.length <= 15 ? whatsappDigits : '';
  return <Shell>
    <Link className="back-btn" to="/explore"><ArrowLeft size={18}/> Explore</Link>
    <div className="detail-hero">
      <div className="detail-icon">{business.logoUrl ? <img src={business.logoUrl} alt={`${business.name} logo`}/> : <CategoryIcon category={business.category}/>}</div>
      <span className="online-badge"><BadgeCheck size={14}/> Verified · Open now</span>
      <h1>{business.name}</h1><p>{business.tagline}</p>
      <div className="biz-meta"><span>{business.category}</span><span><MapPin size={14}/> {business.area}</span>{business.ratingCount > 0 && <span>★ {business.averageRating.toFixed(1)} · {business.ratingCount} reviews</span>}</div>
      <div className="detail-actions">
        <a className="ghost-btn" href={`tel:${business.phone}`}><Phone size={15}/> Call</a>
        {whatsapp && <a className="ghost-btn" href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(`Hi, I found ${business.name} on Ask Ambernath and would like to enquire.`)}`} target="_blank" rel="noreferrer">WhatsApp</a>}
        <button className="ghost-btn" onClick={share}><Share2 size={15}/> Share</button>
        {user?.role === 'customer' && <button className="ghost-btn" onClick={toggleFavorite}><Heart size={15} fill={saved ? 'currentColor' : 'none'}/>{saved ? 'Saved' : 'Save'}</button>}
      </div>
    </div>
    {(business.coverImageUrl || business.shopInsideImageUrl) && <section className="section shop-photo-grid" aria-label="Shop photos">
      {business.coverImageUrl && <figure className="card shop-photo"><img src={business.coverImageUrl} alt={`${business.name} shop from outside`}/><figcaption>Outside the shop</figcaption></figure>}
      {business.shopInsideImageUrl && <figure className="card shop-photo"><img src={business.shopInsideImageUrl} alt={`${business.name} shop interior`}/><figcaption>Inside the shop</figcaption></figure>}
    </section>}
    {business.description && <section className="section card content-card"><h2>About</h2><p>{business.description}</p><p><MapPin size={15}/> {business.address}, {business.area}, {business.city} {business.pincode}</p></section>}
    <section className="section">
      <div className="section-head"><h2>Services</h2></div>
      {business.services.length ? <div className="service-list">{business.services.map((service) =>
        <div key={service.id} className="service-row"><div className="service-info">{service.imageUrl && <img className="service-image" src={service.imageUrl} alt={`${service.name} service`}/>}<div><b>{service.name}</b><small>{service.description || service.unitLabel || 'Available from this business'}</small></div></div>
          <div className="service-price">{money(service.price)}<Link className="small-order" to={orderEntryPath(user, business.id, service.id)}>Add to order</Link></div></div>)}</div> :
        <EmptyState title="Services not listed yet" text="Contact the business directly to ask about availability."/>}
    </section>
    {business.hours?.length > 0 && <section className="section card content-card"><h2>Business hours</h2>{business.hours.map((hour) => <p key={hour.day_of_week}>{['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][hour.day_of_week]}: {hour.is_closed ? 'Closed' : `${hour.open_time} – ${hour.close_time}`}</p>)}</section>}
    {business.reviews?.length > 0 && <section className="section"><div className="section-head"><h2>Customer reviews</h2></div><div className="review-list">{business.reviews.map((review) => <article className="card review-card" key={review.id}><b>★ {review.rating}/5</b><p>{review.comment}</p><small>{review.profiles?.full_name || 'Customer'}</small></article>)}</div></section>}
  </Shell>;
}

const cartStorageKey = 'aa_cart_v1';
function readCart() {
  try { return JSON.parse(sessionStorage.getItem(cartStorageKey) || 'null'); } catch { return null; }
}
function Checkout() {
  const [params] = useSearchParams();
  const businessId = params.get('business');
  const initialCart = readCart();
  const [items, setItems] = useState(initialCart?.businessId === businessId ? initialCart.items : []);
  const [addresses, setAddresses] = useState([]);
  const [form, setForm] = useState({ name: '', phone: '', address: '', area: '', pincode: '', notes: '', paymentMethod: 'cash_on_service' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const publicList = useLoad('/businesses?limit=50');
  const feeConfig = useLoad('/checkout-config');
  const business = publicList.data?.businesses?.find((entry) => entry.id === businessId);
  useEffect(() => { if (user) api.get('/addresses').then((data) => setAddresses(data.addresses)).catch(() => {}); }, [user?.id]);
  useEffect(() => {
    if (!businessId || !params.get('service')) return;
    const serviceId = params.get('service');
    const current = readCart();
    const cartItems = current?.businessId === businessId ? [...current.items] : [];
    const existing = cartItems.find((item) => item.serviceId === serviceId);
    if (existing) existing.quantity += 1;
    else cartItems.push({ serviceId, quantity: 1 });
    const cart = { businessId, items: cartItems, idempotencyKey: current?.businessId === businessId ? current.idempotencyKey || crypto.randomUUID() : crypto.randomUUID() };
    sessionStorage.setItem(cartStorageKey, JSON.stringify(cart));
    setItems(cartItems);
  }, [businessId, params]);
  if (!user) return <Navigate to={`/auth?mode=signup&next=${encodeURIComponent(`${location.pathname}${location.search}`)}`} replace/>;
  if (publicList.error) return <Shell><ErrorState message={publicList.error}/></Shell>;
  if (!publicList.loading && !businessId) return <Shell><EmptyState title="Choose a business first" text="Add a service from a business page before checking out." action={<Link className="primary-btn" to="/explore">Explore services</Link>}/></Shell>;
  if (!publicList.loading && businessId && !business) return <Shell><EmptyState title="Business unavailable" text="It may have gone offline or removed this service. Your basket has not been submitted." action={<Link className="ghost-btn" to="/explore">Explore businesses</Link>}/></Shell>;
  if (!business) return <Shell><Loading label="Loading your order…"/></Shell>;
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const updateQuantity = (serviceId, increment) => {
    const next = items.map((item) => item.serviceId === serviceId ? { ...item, quantity: item.quantity + increment } : item).filter((item) => item.quantity > 0 && item.quantity <= 99);
    setItems(next);
    const current = readCart();
    sessionStorage.setItem(cartStorageKey, JSON.stringify({ businessId, items: next, idempotencyKey: current?.idempotencyKey || crypto.randomUUID() }));
  };
  const placeOrder = async (event) => {
    event.preventDefault();
    if (!items.length) { setError('Add at least one available service to your order.'); return; }
    if (form.address.trim().length < 5) { setError('Enter a complete service address.'); return; }
    setBusy(true); setError('');
    try {
      const result = await api.post('/orders', {
        businessId,
        items,
        customerName: form.name || user.name,
        customerPhone: form.phone || user.phone,
        deliveryAddress: { address_line_1: form.address, area: form.area || 'Ambernath', pincode: form.pincode },
        notes: form.notes,
        paymentMethod: form.paymentMethod,
        idempotencyKey: readCart()?.idempotencyKey || crypto.randomUUID(),
      });
      sessionStorage.removeItem(cartStorageKey);
      navigate(`/orders/${result.order.id}`, { state: { placed: true } });
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const subtotal = items.reduce((sum, item) => {
    const service = business.services.find((entry) => entry.id === item.serviceId);
    return sum + (service ? service.price * item.quantity : 0);
  }, 0);
  const platformFee = feeConfig.data?.platformFee ?? 0;
  const deliveryFee = feeConfig.data?.deliveryFee ?? 0;
  return <Shell>
    <PageHead title="Checkout" text={`Order from ${business.name}`}/>
    <div className="checkout-grid"><form className="card checkout-form" onSubmit={placeOrder}>
      {!items.length && <EmptyState title="Your order is empty" text="Choose a service from this business to continue." action={<Link className="ghost-btn" to={`/business/${business.slug}`}>View services</Link>}/>}
      {items.map((item) => {
        const service = business.services.find((entry) => entry.id === item.serviceId);
        return <div className="checkout-item" key={item.serviceId}>{service ?
          <><div><b>{service.name}</b><small>{money(service.price)} each</small></div><div className="qty"><button type="button" aria-label={`Remove one ${service.name}`} onClick={() => updateQuantity(item.serviceId, -1)}>−</button><span>{item.quantity}</span><button type="button" aria-label={`Add one ${service.name}`} onClick={() => updateQuantity(item.serviceId, 1)}>+</button></div></> :
          <><div><b>Service no longer available</b><small>Remove this item to continue.</small></div><button type="button" className="ghost-btn" onClick={() => updateQuantity(item.serviceId, -item.quantity)}>Remove</button></>}
        </div>;
      })}
      <label>Your name<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder={user.name} maxLength={100}/></label>
      <label>Phone number<input type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder={user.phone || 'Your contact number'} required/></label>
      {addresses.length > 0 && <label>Saved address<select defaultValue="" onChange={(event) => { const address = addresses.find((entry) => entry.id === event.target.value); if (address) setForm({ ...form, address: address.address_line_1, area: address.area, pincode: address.pincode }); }}><option value="">Choose a saved address</option>{addresses.map((address) => <option value={address.id} key={address.id}>{address.label} · {address.area}</option>)}</select></label>}
      <label>Service address<textarea value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} required minLength={5} maxLength={500} placeholder="House / building, street and landmark"/></label>
      <div className="field-row"><label>Area<select value={form.area} onChange={(event) => setForm({ ...form, area: event.target.value })}><option value="">Select area</option>{areas.map((area) => <option key={area}>{area}</option>)}</select></label><label>PIN code<input inputMode="numeric" value={form.pincode} onChange={(event) => setForm({ ...form, pincode: event.target.value })} pattern="[0-9]{6}" maxLength={6}/></label></div>
      <label>Notes for the business (optional)<textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} maxLength={1000}/></label>
      <label>Payment method<select value={form.paymentMethod} onChange={(event) => setForm({ ...form, paymentMethod: event.target.value })}><option value="cash_on_service">Cash on service</option><option value="upi_on_service">UPI on service</option></select></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="primary-btn wide" disabled={busy || !items.length || feeConfig.loading || Boolean(feeConfig.error)}>{busy ? 'Placing order…' : 'Place order'}</button>
    </form><aside className="card summary"><h3>Order summary</h3><div><span>Services ({totalQuantity})</span><b>{money(subtotal)}</b></div>
      {feeConfig.loading ? <p className="muted-note">Loading applicable fees…</p> : feeConfig.error ? <p className="form-error" role="alert">Fees couldn’t be confirmed. Try again before placing your order.</p> : <>
        <div><span>Platform fee</span><b>{money(platformFee)}</b></div><div><span>Delivery fee</span><b>{money(deliveryFee)}</b></div>
        <p className="muted-note">The fees shown above are included in your order total. Pay the business using your selected method after it accepts the request.</p>
        <hr/><div className="summary-total"><span>Total</span><b>{money(subtotal + platformFee + deliveryFee)}</b></div>
      </>}
    </aside></div>
  </Shell>;
}

function Orders() {
  const { user } = useAuth();
  const path = user?.role === 'business_owner' ? '/orders/business' : ['admin', 'super_admin'].includes(user?.role) ? '/orders/admin' : '/orders/my';
  const result = useLoad(path);
  return <Shell><PageHead title={user?.role === 'business_owner' ? 'Incoming orders' : 'Your orders'} text="Order updates are shown here."/>
    {result.loading ? <Loading/> : result.error ? <ErrorState message={result.error}/> : result.data?.orders?.length ?
      <div className="order-list">{result.data.orders.map((order) => <OrderCard key={order.id} order={order}/>)}</div> :
      <EmptyState title="No orders yet" text="When you place or receive an order, it will appear here." action={<Link className="primary-btn" to="/explore">Explore services</Link>}/>}
  </Shell>;
}

function OrderCard({ order }) {
  return <Link className="order-card" to={`/orders/${order.id}`}><div><b>{order.orderNumber}</b><p>{order.businessName}</p><small>{new Date(order.createdAt).toLocaleString()}</small></div><div className="order-right"><span className={`status status-${order.status.toLowerCase().replaceAll(' ', '-')}`}>{order.status}</span><b>{money(order.total)}</b></div><ChevronRight size={17}/></Link>;
}

function OrderDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [refresh, setRefresh] = useState(0);
  const result = useLoad(`/orders/${encodeURIComponent(id)}`, refresh);
  const [busy, setBusy] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const toast = useToast();
  const order = result.data?.order;
  const ownerActions = { Pending: ['Accepted', 'Rejected'], Accepted: ['Preparing', 'Scheduled', 'Cancelled'], Preparing: ['Out for Delivery', 'Completed'], Scheduled: ['In Progress', 'Cancelled'], 'In Progress': ['Completed', 'Cancelled'], 'Out for Delivery': ['Completed', 'Cancelled'] };
  const actions = user?.role === 'customer' ? (order?.status === 'Pending' ? ['Cancelled'] : []) : ownerActions[order?.status] || [];
  const changeStatus = async (status) => {
    setBusy(true);
    try { await api.patch(`/orders/${order.id}/status`, { status }); setRefresh((value) => value + 1); toast(`Order ${status.toLowerCase()}`); }
    catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  const submitReview = async (event) => {
    event.preventDefault(); setBusy(true);
    try { await api.post('/reviews', { orderId: order.id, businessId: order.businessId, rating, comment }); setReviewed(true); toast('Review submitted'); }
    catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  if (result.loading) return <Shell><Loading/></Shell>;
  if (result.error) return <Shell><EmptyState title="Order unavailable" text={result.error} action={<Link className="ghost-btn" to="/orders">Back to orders</Link>}/></Shell>;
  return <Shell><Link className="back-btn" to="/orders"><ArrowLeft size={18}/> Orders</Link><PageHead title={order.orderNumber} text={order.businessName}/>
    <div className="card order-detail-card"><div className="section-head"><h2>Order status</h2><span className={`status status-${order.status.toLowerCase().replaceAll(' ', '-')}`}>{order.status}</span></div>
      <p>Placed {new Date(order.createdAt).toLocaleString()}</p>
      <div className="timeline">{order.events.map((event, index) => <div key={`${event.createdAt}-${index}`} className="timeline-item"><span className="timeline-dot"/><div><b>{event.status}</b><small>{new Date(event.createdAt).toLocaleString()}</small>{event.note && <p>{event.note}</p>}</div></div>)}</div>
      <h3>Items</h3>{order.items.map((item) => <div className="line" key={item.id}><span>{item.itemName} × {item.quantity}</span><b>{money(item.lineTotal)}</b></div>)}
      <div className="summary-total"><span>Total</span><b>{money(order.total)}</b></div>
      <p className="muted-note">{order.paymentMethod === 'upi_on_service' ? 'UPI on service' : 'Cash on service'} · Payment is collected by the business at service time.</p>
      {actions.length > 0 && <div className="action-row">{actions.map((status) => <button key={status} className={status === 'Rejected' || status === 'Cancelled' ? 'danger-btn' : 'primary-btn'} disabled={busy} onClick={() => changeStatus(status)}>{orderActionLabel(user?.role, status)}</button>)}</div>}
      {order.status === 'Completed' && user?.role === 'customer' && !reviewed && !order.hasReview && <form className="review-form" onSubmit={submitReview}><h3>How was the service?</h3><label>Rating<select value={rating} onChange={(event) => setRating(Number(event.target.value))}>{[5,4,3,2,1].map((value) => <option value={value} key={value}>{value} out of 5</option>)}</select></label><label>Comment (optional)<textarea maxLength={2000} value={comment} onChange={(event) => setComment(event.target.value)}/></label><button className="primary-btn" disabled={busy}>Submit review</button></form>}
      {(reviewed || order.hasReview) && <p role="status" className="muted-note">Thank you for your review.</p>}
      {order.status === 'Completed' && user?.role === 'customer' && <button className="ghost-btn reorder" onClick={() => {
        const items = order.items.filter((item) => item.serviceId).map((item) => ({ serviceId: item.serviceId, quantity: item.quantity }));
        if (!items.length) { toast('The original services are no longer available to reorder.', 'error'); return; }
        sessionStorage.setItem(cartStorageKey, JSON.stringify({ businessId: order.businessId, items, idempotencyKey: crypto.randomUUID() }));
        navigate(`/checkout?business=${order.businessId}`);
      }}>Order these services again</button>}
    </div>
  </Shell>;
}

function AuthPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user, login, register, requestPhoneOtp, verifyPhoneOtp, resetPassword, updatePassword } = useAuth();
  const initialMode = params.get('mode') || 'login';
  const [mode, setMode] = useState(initialMode);
  const [form, setForm] = useState({
    name: '', email: '', phone: '', password: '',
    role: params.get('role') === 'business_owner' ? 'business_owner' : 'customer',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [authMethod, setAuthMethod] = useState('email');
  const [phoneCodeSent, setPhoneCodeSent] = useState(false);
  const [phoneCode, setPhoneCode] = useState('');
  const nextPath = getNextPath(params.get('next'));
  if (user && mode !== 'update-password') return <Navigate to={nextPath} replace/>;
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      if ((mode === 'login' || mode === 'signup') && authMethod === 'phone') {
        if (!phoneCodeSent) {
          await requestPhoneOtp(form.phone, { name: form.name, role: form.role, createAccount: mode === 'signup' });
          setPhoneCodeSent(true);
        } else {
          await verifyPhoneOtp(form.phone, phoneCode);
          navigate(mode === 'signup' && form.role === 'business_owner' ? '/list-business' : nextPath);
        }
      } else if (mode === 'login') { await login(form.email, form.password); navigate(nextPath); }
      else if (mode === 'signup') {
        const result = await register(form);
        if (result.needsEmailConfirmation) { setMode('confirm'); return; }
        navigate(form.role === 'business_owner' ? '/list-business' : nextPath);
      } else if (mode === 'forgot') { await resetPassword(form.email); setMode('sent'); }
      else if (mode === 'update-password') { await updatePassword(form.password); toast('Password updated'); navigate('/account'); }
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const isComplete = mode === 'confirm' || mode === 'sent';
  const heading = {
    login: 'Welcome back',
    signup: form.role === 'business_owner' ? 'Join as a local business' : 'Create your account',
    forgot: 'Reset your password',
    sent: 'Check your inbox',
    confirm: 'Verify your email',
    'update-password': 'Choose a new password',
  }[mode] || 'Welcome back';
  const description = {
    login: authMethod === 'phone' ? 'Get a one-time sign-in code on WhatsApp.' : 'Sign in to continue your journey with Ask Ambernath.',
    signup: form.role === 'business_owner'
      ? 'Create your owner account, then set up your business listing.'
      : 'Join your neighbourhood and discover what Ambernath has to offer.',
    forgot: 'Enter the email address linked to your account and we’ll send password reset instructions.',
    sent: 'If an account can receive email at that address, password reset instructions are on their way.',
    confirm: 'If an account can receive email at that address, a verification link is on its way.',
    'update-password': 'Choose a strong password you have not used before.',
  }[mode];
  const changeMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    setShowPassword(false);
    setPhoneCodeSent(false);
    setPhoneCode('');
    setAuthMethod('email');
  };
  const changeAuthMethod = (nextMethod) => {
    setAuthMethod(nextMethod);
    setError('');
    setPhoneCodeSent(false);
    setPhoneCode('');
  };
  return <div className="auth-page">
    <header className="auth-site-header">
      <Link to="/" className="auth-site-brand" aria-label="Ask Ambernath home">
        <img src="/ask-ambernath-logo-transparent.png" alt="" />
        <span>Ask <b>Ambernath</b></span>
      </Link>
      <nav className="auth-site-actions" aria-label="Site navigation">
        <Link to="/explore" className="auth-header-explore">Explore</Link>
        <button type="button" className="auth-header-cta" onClick={() => changeMode(mode === 'login' ? 'signup' : 'login')}>
          {mode === 'login' ? 'Create account' : 'Sign in'}
        </button>
      </nav>
    </header>
    <main className="auth-layout">
    <section className="auth-intro" aria-label="About Ask Ambernath">
      <div className="auth-intro-copy">
        <span className="auth-kicker"><MapPin size={14}/> YOUR NEIGHBOURHOOD, CONNECTED</span>
        <h1>Your City. Your People. <span>Your Possibilities.</span></h1>
        <p>Discover local businesses, connect with services, and grow together with Ambernath.</p>
        <ul className="auth-benefits">
          <li><span><Search size={16}/></span>Discover local businesses</li>
          <li><span><BadgeCheck size={16}/></span>Find trusted services</li>
          <li><span><Building2 size={16}/></span>Grow your business</li>
        </ul>
      </div>
      <div className="auth-city-art" aria-hidden="true">
        <div className="auth-art-glow"/>
        <svg viewBox="0 0 640 300" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M37 265h566M66 265v-89h52v89m17 0V139h61v126m15 0v-62h37v62m16 0V99h70v166m15 0v-47h45v47m15 0V151h55v114m18 0v-78h55v78m17 0v-44h42v44" stroke="currentColor" strokeWidth="2"/>
          <path d="M142 158h10m20 0h10m-40 19h10m20 0h10m102-49h14m20 0h14m-48 21h14m20 0h14m-48 21h14m20 0h14m92 20h12m18 0h12m-42 19h12m18 0h12m54-40h12m18 0h12m-42 19h12m18 0h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".8"/>
          <path d="m87 166 57-42 69 17 73-64 71 33 67-47 60 41 70-27" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 7" opacity=".65"/>
          <circle cx="87" cy="166" r="5" fill="#D6C8FF"/><circle cx="213" cy="141" r="5" fill="#D6C8FF"/><circle cx="286" cy="77" r="5" fill="#D6C8FF"/><circle cx="357" cy="110" r="5" fill="#D6C8FF"/><circle cx="424" cy="63" r="5" fill="#D6C8FF"/><circle cx="484" cy="104" r="5" fill="#D6C8FF"/><circle cx="554" cy="77" r="5" fill="#D6C8FF"/>
          <path d="M286 61c-9 0-16 7-16 16 0 12 16 27 16 27s16-15 16-27c0-9-7-16-16-16Zm0 21a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z" fill="#fff" fillRule="evenodd"/>
        </svg>
        <span className="auth-art-label"><MapPin size={14}/> Ambernath, Maharashtra</span>
      </div>
      <p className="auth-footer-note">Made for the place we call home.</p>
    </section>

    <section className="auth-panel" aria-label="Account access">
      <div className="auth-card">
        <div className="auth-card-heading">
          {isComplete && <span className="auth-success-icon"><BadgeCheck size={22}/></span>}
          <h2>{heading}</h2>
          <p>{description}</p>
        </div>
        {isComplete ? <div className="auth-completion">
          <p>{mode === 'sent' ? 'Check your email for a secure link to choose a new password. You can return here to sign in once you’re done.' : 'Open the link in your email to confirm your address. Once confirmed, come back here to sign in.'}</p>
          <button type="button" className="primary-btn auth-submit" onClick={() => changeMode('login')}>Back to sign in</button>
        </div> : <form className="auth-form" onSubmit={submit}>
          {(mode === 'login' || mode === 'signup') && <div className="auth-method-switch" role="group" aria-label="Sign-in method">
            <button type="button" className={authMethod === 'email' ? 'active' : ''} onClick={() => changeAuthMethod('email')}>Email</button>
            <button type="button" className={authMethod === 'phone' ? 'active' : ''} onClick={() => changeAuthMethod('phone')}>Phone / WhatsApp</button>
          </div>}
          {mode === 'signup' && <>
            <label htmlFor="auth-name">Full name</label>
            <input id="auth-name" autoComplete="name" required minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Your name"/>
          </>}
          {mode !== 'update-password' && (mode === 'forgot' || authMethod === 'email') && <>
            <label htmlFor="auth-email">{mode === 'forgot' ? 'Email address' : 'Email'}</label>
            <input id="auth-email" type="email" inputMode="email" autoComplete="email" required value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} maxLength={254} placeholder="you@example.com"/>
          </>}
          {(mode === 'signup' || (mode === 'login' && authMethod === 'phone')) && <>
            <label htmlFor="auth-phone">Mobile number {mode === 'signup' && authMethod === 'email' && <span className="auth-optional">(optional)</span>}</label>
            <input id="auth-phone" type="tel" autoComplete="tel" maxLength={20} required={authMethod === 'phone'} disabled={phoneCodeSent} value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="+91 98765 43210"/>
            {authMethod === 'phone' && phoneCodeSent && <>
              <label htmlFor="auth-phone-code">WhatsApp verification code</label>
              <input id="auth-phone-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4,8}" maxLength={8} required value={phoneCode} onChange={(event) => setPhoneCode(event.target.value)} placeholder="Enter the code"/>
            </>}
          </>}
          {mode === 'signup' && <>
            <label htmlFor="auth-role">I’m joining as</label>
            <select id="auth-role" value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
              <option value="customer">A customer</option>
              <option value="business_owner">A business owner</option>
            </select>
            {form.role === 'business_owner' && <p className="auth-field-note">After creating your account, you’ll add your business name, category, contact details, and Ambernath area.</p>}
          </>}
          {mode !== 'forgot' && (authMethod === 'email' || mode === 'update-password') && <>
            <div className="auth-password-label">
              <label htmlFor="auth-password">Password</label>
              {mode === 'login' && <button type="button" className="auth-link" onClick={() => changeMode('forgot')}>Forgot password?</button>}
            </div>
            <div className="auth-password-input">
              <LockKeyhole size={17} aria-hidden="true"/>
              <input id="auth-password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'login' ? 1 : 8} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder={mode === 'login' ? 'Enter your password' : 'At least 8 characters'}/>
              <button type="button" className="auth-password-toggle" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>
                {showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}
              </button>
            </div>
            {mode !== 'login' && <p className="auth-field-note">Use at least 8 characters for a stronger password.</p>}
          </>}
          {error && <p className="form-error auth-error" role="alert">{error}</p>}
          <button className="primary-btn auth-submit" disabled={busy} aria-busy={busy}>
            {busy ? 'Please wait…' : (mode === 'login' || mode === 'signup') && authMethod === 'phone' ? phoneCodeSent ? 'Verify WhatsApp code' : 'Send WhatsApp code' : mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : mode === 'forgot' ? 'Send reset instructions' : 'Update password'}
          </button>
          {(mode === 'login' || mode === 'signup') && <p className="auth-switch">
            {mode === 'login' ? 'New to Ask Ambernath?' : 'Already have an account?'}{' '}
            <button type="button" className="auth-link" onClick={() => changeMode(mode === 'login' ? 'signup' : 'login')}>
              {mode === 'login' ? 'Create an account' : 'Sign in'}
            </button>
          </p>}
          {mode === 'signup' && form.role === 'customer' && <button type="button" className="auth-business-link" onClick={() => setForm({ ...form, role: 'business_owner' })}>
            <Building2 size={16}/> Register as a local business <ChevronRight size={16}/>
          </button>}
          {mode === 'forgot' && <button type="button" className="auth-back-link" onClick={() => changeMode('login')}><ArrowLeft size={15}/> Back to sign in</button>}
        </form>}
        <p className="auth-legal">By continuing, you agree to our <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy Policy</Link>.</p>
      </div>
      <p className="auth-mobile-note">Made for the place we call home.</p>
    </section>
    </main>
  </div>;
}

function Account() {
  const { user, logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  if (!user) return <Shell><PageHead title="Your account" text="Sign in to see your orders and saved businesses."/><Link className="primary-btn" to="/auth">Sign in / Sign up</Link></Shell>;
  const signOut = async () => { setBusy(true); try { await logout(); } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); } };
  const links = [
    ['/account/profile', 'Profile and contact', User], ['/account/security', 'Password & account security', ShieldCheck],
    ['/account/news', 'My news submissions', Newspaper],
    ['/emergency/requests', 'My emergency requests', HeartPulse],
    ['/orders', 'Orders and bookings', Package], ['/account/addresses', 'Saved addresses', MapPin],
    ['/account/favorites', 'Saved businesses', Heart], ['/account/notifications', 'Notifications', Bell],
    ...(user.role === 'business_owner' ? [['/business', 'Business dashboard', Store]] : []),
    ...(['admin', 'super_admin'].includes(user.role) ? [['/admin', 'Admin dashboard', ShieldCheck], ['/admin/news', 'News moderation', Newspaper]] : []),
  ];
  return <Shell><div className="account-hero"><div className="avatar">{user.name?.charAt(0) || 'A'}</div><div><h1>{user.name}</h1><p>{user.email}</p><span className="role-label">{roleNames[user.role]}</span></div></div>
    <div className="menu-list">{links.map(([to, title, Icon]) => <Link key={to} to={to}><Icon size={18}/><span>{title}</span><ChevronRight size={16}/></Link>)}
      <Link to="/support"><Phone size={18}/><span>Contact support</span><ChevronRight size={16}/></Link>
      <button disabled={busy} onClick={signOut}><span>Sign out</span><ChevronRight size={16}/></button>
    </div>
    <div className="legal-links"><Link to="/jobs">Work with us</Link><Link to="/suggestions">Suggestion</Link><Link to="/requirements">Request a service</Link><Link to="/terms">Terms</Link><Link to="/privacy">Privacy</Link><Link to="/cancellation">Cancellation policy</Link></div>
  </Shell>;
}

function DeleteAccountDialog({ onClose, onDelete, onDeleted }) {
  const dialogRef = useRef(null);
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await onDelete(confirmation);
      onDeleted(result.signOutError);
    } catch (deleteError) {
      setError(deleteError.message);
      setBusy(false);
    }
  };

  return <dialog
    className="delete-account-dialog"
    ref={dialogRef}
    aria-labelledby="delete-account-title"
    aria-describedby="delete-account-warning"
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
  >
    <form onSubmit={submit}>
      <h2 id="delete-account-title">Delete your account?</h2>
      <p id="delete-account-warning">This action is irreversible. Your profile, sign-in credentials, saved items, and customer order/review data will be deleted. Any business listing will be taken offline, and historical order records may remain.</p>
      <p>Business-owner accounts cannot be deleted while active orders or payment processing are pending. Resolve them first or contact support.</p>
      <label htmlFor="delete-account-confirmation">Type DELETE to confirm</label>
      <input
        id="delete-account-confirmation"
        autoFocus
        autoComplete="off"
        value={confirmation}
        onChange={(event) => setConfirmation(event.target.value)}
        required
      />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="delete-account-actions">
        <button type="button" className="ghost-btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="danger-btn" disabled={busy || confirmation !== 'DELETE'}>
          {busy ? 'Deleting…' : 'Permanently delete'}
        </button>
      </div>
    </form>
  </dialog>;
}

function AddressBook() {
  const [refresh, setRefresh] = useState(0);
  const result = useLoad('/addresses', refresh);
  const [form, setForm] = useState({ label: 'Home', recipient_name: '', phone: '', address_line_1: '', area: '', city: 'Ambernath', pincode: '' });
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async (event) => {
    event.preventDefault(); setBusy(true);
    try { await api.post('/addresses', form); setRefresh((value) => value + 1); setForm({ ...form, recipient_name: '', phone: '', address_line_1: '', pincode: '' }); toast('Address saved'); }
    catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  const remove = async (id) => { try { await api.delete(`/addresses/${id}`); setRefresh((value) => value + 1); toast('Address removed'); } catch (error) { toast(error.message, 'error'); } };
  return <Shell><PageHead title="Saved addresses" text="Manage your Ambernath service locations."/>
    {result.loading ? <Loading/> : result.error ? <ErrorState message={result.error}/> : result.data?.addresses?.map((address) => <div className="card address-card" key={address.id}><b>{address.label}</b><p>{address.address_line_1}, {address.area} {address.pincode}</p><button className="text-button danger-text" onClick={() => remove(address.id)}>Remove</button></div>)}
    <form className="card auth-form" onSubmit={save}><h2>Add an address</h2>
      {Object.entries({ label: 'Label', recipient_name: 'Recipient name', phone: 'Phone', address_line_1: 'Address', area: 'Area', pincode: 'PIN code' }).map(([key, label]) => <label key={key}>{label}<input required value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} maxLength={200}/></label>)}
      <button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : 'Save address'}</button>
    </form>
  </Shell>;
}

function ProfileSettings() {
  const { user, updateProfile } = useAuth();
  const [form, setForm] = useState({ fullName: user.name || '', phone: user.phone || '' });
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async (event) => {
    event.preventDefault(); setBusy(true);
    try { await updateProfile(form); toast('Profile updated'); } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  return <Shell><PageHead title="Profile and contact" text="Keep your account details up to date."/><form className="card auth-form" onSubmit={save}><label>Name<input required minLength={2} maxLength={100} value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })}/></label><label>Email<input value={user.email} disabled/><small>Email is managed by Supabase Auth.</small></label><label>Phone<input type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })}/></label><button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button></form></Shell>;
}

function PasswordSettings() {
  const { user, updatePassword, deleteAccount } = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();
  const save = async (event) => {
    event.preventDefault(); setBusy(true);
    try { await updatePassword(password); setPassword(''); toast('Password updated'); } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  return <Shell>
    <PageHead title="Password & account security" text="Update your password or permanently delete your account."/>
    <section className="security-section">
      <h2>Change password</h2>
      <p>Choose a new password with at least 8 characters.</p>
      <form className="card auth-form" onSubmit={save}>
        <label>New password<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)}/></label>
        <button className="primary-btn" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
      </form>
    </section>
    {['customer', 'business_owner'].includes(user?.role) && <section className="delete-account-section" aria-labelledby="delete-account-section-title">
      <div>
        <span className="delete-account-eyebrow">PERMANENT ACTION</span>
        <h2 id="delete-account-section-title">Delete account</h2>
        <p>This permanently deletes your sign-in and personal account data. Business-owner listings will be taken offline; historical order records may be retained.</p>
      </div>
      <button className="danger-btn" onClick={() => setDeleteDialogOpen(true)}><Trash2 size={17}/> Delete account</button>
    </section>}
    {deleteDialogOpen && <DeleteAccountDialog
      onClose={() => setDeleteDialogOpen(false)}
      onDelete={deleteAccount}
      onDeleted={(signOutError) => {
        setDeleteDialogOpen(false);
        navigate('/', { replace: true });
        toast(signOutError ? `Account deleted, but local sign-out needs attention: ${signOutError}` : 'Your account has been deleted.', signOutError ? 'error' : 'success');
      }}
    />}
  </Shell>;
}

function Favorites() {
  const result = useLoad('/favorites');
  return <Shell><PageHead title="Saved businesses" text="Businesses you’ve bookmarked for later."/>
    {result.loading ? <Loading/> : result.error ? <ErrorState message={result.error}/> : result.data?.businesses?.length ?
      <div className="business-grid">{result.data.businesses.map((business) => <BusinessCard business={business} key={business.id}/>)}</div> :
      <EmptyState title="No saved businesses" text="Save local providers from their business page to find them here." action={<Link className="primary-btn" to="/explore">Explore</Link>}/>}
  </Shell>;
}

function Notifications() {
  const result = useLoad('/notifications');
  const toast = useToast();
  const markRead = async (id) => { try { await api.patch(`/notifications/${id}/read`, {}); toast('Notification marked as read'); } catch (error) { toast(error.message, 'error'); } };
  return <Shell><PageHead title="Notifications" text="Order and business updates for your account."/>
    {result.loading ? <Loading/> : result.error ? <ErrorState message={result.error}/> : result.data?.notifications?.length ?
      <div className="notification-list">{result.data.notifications.map((item) => <article className={`card notification-card ${item.read_at ? 'is-read' : ''}`} key={item.id}><b>{item.title}</b><p>{item.message}</p><small>{new Date(item.created_at).toLocaleString()}</small>{!item.read_at && <button className="text-button" onClick={() => markRead(item.id)}>Mark as read</button>}</article>)}</div> :
      <EmptyState title="You’re all caught up" text="Important account and order updates will appear here."/>}
  </Shell>;
}

function ListBusiness() {
  const { user } = useAuth();
  const categories = useLoad('/categories');
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: '', categoryId: '', phone: user?.phone || '', whatsappPhone: '', email: user?.email || '',
    tagline: '', description: '', addressLine: '', area: '', pincode: '', services: [{ name: '', price: 0 }],
  });
  if (!user) return <Navigate to="/auth?next=%2Flist-business" replace/>;
  const setService = (index, key, value) => setForm((old) => ({ ...old, services: old.services.map((service, i) => i === index ? { ...service, [key]: value } : service) }));
  const submit = async (event) => {
    event.preventDefault(); setBusy(true);
    try {
      await api.post('/businesses', { ...form, services: form.services.filter((service) => service.name.trim()).map((service) => ({ ...service, price: Number(service.price) })) });
      toast('Business submitted for verification'); navigate('/business');
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  return <Shell><PageHead title="List your business" text="Create a listing for customers in Ambernath. New listings stay private until verified."/>
    {categories.error ? <ErrorState message={categories.error}/> : categories.loading ? <Loading label="Loading business categories…"/> :
      <form className="card onboarding-form" onSubmit={submit}>
        <div className="form-section"><h2>Business details</h2>
          <label>Business name<input required minLength={2} maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}/></label>
          <label>Category<select required value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}><option value="">Choose a category</option>{categories.data.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label>Short description<input maxLength={180} value={form.tagline} onChange={(event) => setForm({ ...form, tagline: event.target.value })}/></label>
          <label>About your business<textarea maxLength={3000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })}/></label>
        </div>
        <div className="form-section"><h2>Contact and location</h2>
          <div className="field-row"><label>Phone<input required type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })}/></label><label>WhatsApp (optional)<input type="tel" value={form.whatsappPhone} onChange={(event) => setForm({ ...form, whatsappPhone: event.target.value })}/></label></div>
          <label>Contact email<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })}/></label>
          <label>Address<input required minLength={4} value={form.addressLine} onChange={(event) => setForm({ ...form, addressLine: event.target.value })}/></label>
          <div className="field-row"><label>Area<input required value={form.area} onChange={(event) => setForm({ ...form, area: event.target.value })} placeholder="Ambernath East / West / MIDC"/></label><label>PIN code<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={form.pincode} onChange={(event) => setForm({ ...form, pincode: event.target.value })}/></label></div>
        </div>
        <div className="form-section"><h2>Services and starting prices</h2>{form.services.map((service, index) => <div className="field-row service-edit" key={index}><label>Service<input required={index === 0} value={service.name} onChange={(event) => setService(index, 'name', event.target.value)}/></label><label>Price in ₹<input type="number" min="0" max="1000000" required value={service.price} onChange={(event) => setService(index, 'price', event.target.value)}/></label>{form.services.length > 1 && <button className="ghost-btn" type="button" aria-label="Remove service" onClick={() => setForm({ ...form, services: form.services.filter((_, i) => i !== index) })}><X size={16}/></button>}</div>)}
          <button type="button" className="ghost-btn" onClick={() => setForm({ ...form, services: [...form.services, { name: '', price: 0 }] })}><Plus size={16}/> Add service</button>
        </div>
        <p className="muted-note">By submitting, you confirm that the contact and business information is accurate. Document uploads and verification are available in your owner dashboard.</p>
        <button className="primary-btn" disabled={busy}>{busy ? 'Submitting…' : 'Submit for verification'}</button>
      </form>}
  </Shell>;
}

function BusinessPortal() {
  const [businessId, setBusinessId] = useState('');
  const [refresh, setRefresh] = useState(0);
  const businesses = useLoad('/owner/businesses', refresh);
  const orders = useLoad('/orders/business', refresh);
  const toast = useToast();
  useEffect(() => { if (!businessId && businesses.data?.businesses?.length) setBusinessId(businesses.data.businesses[0].id); }, [businesses.data, businessId]);
  const business = businesses.data?.businesses?.find((item) => item.id === businessId);
  const myOrders = (orders.data?.orders || []).filter((item) => item.businessId === businessId);
  const setOnline = async (online) => {
    try { await api.patch(`/owner/businesses/${business.id}/online`, { online }); setRefresh((value) => value + 1); toast(online ? 'Business is online' : 'Business is offline'); }
    catch (error) { toast(error.message, 'error'); }
  };
  return <Shell><PageHead title="Business dashboard" text="Manage your listings, services, and incoming requests." action={<Link className="primary-btn" to="/list-business">Add business</Link>}/>
    {businesses.loading ? <Loading/> : businesses.error ? <ErrorState message={businesses.error}/> : !businesses.data.businesses.length ?
      <EmptyState title="Set up your first business" text="Add your Ambernath listing to begin verification." action={<Link className="primary-btn" to="/list-business">List your business</Link>}/> :
      <>
        {businesses.data.businesses.length > 1 && <label className="business-select">Selected business<select value={businessId} onChange={(event) => setBusinessId(event.target.value)}>{businesses.data.businesses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        {business && <><div className="card owner-business-card"><div><span className={`status status-${business.verificationStatus?.toLowerCase().replaceAll(' ', '-')}`}>{business.verificationStatus}</span><h2>{business.name}</h2><p>{business.tagline || business.area}</p></div><div className="online-control"><span>{business.online ? 'Online' : 'Offline'}</span><button disabled={business.verificationStatus !== 'verified' || (!business.isActive && !business.online)} className={`switch ${business.online ? 'is-on' : ''}`} role="switch" aria-checked={business.online} aria-label="Business online status" onClick={() => setOnline(!business.online)}><span/></button></div></div>
          {business.verificationStatus === 'verified' && !business.online && business.isActive && <div className="card publish-hint"><p>Your business is verified but not visible to customers yet. Publish it to appear in search and the home page.</p><button className="primary-btn" onClick={() => setOnline(true)}>Publish listing</button></div>}
          {business.verificationStatus === 'verified' && !business.isActive && <p className="muted-note">This listing has been disabled and cannot be published. Please contact support.</p>}
          <BusinessUploads business={business}/>
          <div className="stats-grid"><Stat title="Orders received" value={myOrders.length}/><Stat title="Pending" value={myOrders.filter((item) => item.status === 'Pending').length}/><Stat title="Completed" value={myOrders.filter((item) => item.status === 'Completed').length}/><Stat title="Completed revenue" value={money(myOrders.filter((item) => item.status === 'Completed').reduce((sum, item) => sum + item.total, 0))}/></div>
          <section className="section"><div className="section-head"><h2>Services</h2></div><div className="service-list">{business.services.map((service) => <OwnerServiceEdit businessId={business.id} service={service} key={service.id} onSaved={() => setRefresh((value) => value + 1)}/>)}</div><NewOwnerService businessId={business.id} onSaved={() => setRefresh((value) => value + 1)}/></section>
          <BusinessHoursEditor business={business} onSaved={() => setRefresh((value) => value + 1)}/>
          <section className="section"><div className="section-head"><h2>Incoming orders</h2><Link to="/orders">View all</Link></div>{orders.loading ? <Loading/> : orders.error ? <ErrorState message={orders.error}/> : myOrders.length ? <div className="order-list">{myOrders.slice(0, 10).map((order) => <OrderCard key={order.id} order={order}/>)}</div> : <EmptyState title="No incoming orders" text="New customer bookings will appear here."/>}</section>
        </>}
      </>}
  </Shell>;
}

function Stat({ title, value }) { return <div className="card stat-card"><span>{title}</span><b>{value}</b></div>; }

function OwnerServiceEdit({ businessId, service, onSaved }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(service.name);
  const [price, setPrice] = useState(service.price);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      await uploadServiceImage(businessId, service.id, file);
      onSaved();
      toast('Service photo uploaded');
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  const save = async (event) => {
    event.preventDefault(); setBusy(true);
    try { await api.patch(`/owner/services/${service.id}`, { name, price: Number(price) }); onSaved(); setOpen(false); toast('Service updated'); }
    catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  const toggle = async () => {
    setBusy(true);
    try { await api.patch(`/owner/services/${service.id}`, { isAvailable: !service.isAvailable }); onSaved(); }
    catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  return <div className="owner-service"><div className="service-row"><div className="service-info">{service.imageUrl && <img className="service-image" src={service.imageUrl} alt={`${service.name} service`}/>}<div><b>{service.name}</b><small>{service.isAvailable ? 'Available' : 'Paused'}</small><label className="service-photo-control">{service.imageUrl ? 'Change photo' : 'Add service photo'}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => { upload(event.target.files?.[0]); event.target.value = ''; }}/></label></div></div><div className="service-price">{money(service.price)}<button className="small-order text-button" disabled={busy} onClick={toggle}>{service.isAvailable ? 'Pause' : 'Make available'}</button><button className="small-order text-button" disabled={busy} onClick={() => setOpen(!open)}>{open ? 'Close edit' : 'Edit price'}</button></div></div>
    {open && <form className="inline-form service-inline" onSubmit={save}><label>Service name<input required value={name} onChange={(event) => setName(event.target.value)}/></label><label>Price in ₹<input required type="number" min="0" max="1000000" value={price} onChange={(event) => setPrice(event.target.value)}/></label><button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></form>}
  </div>;
}

async function uploadServiceImage(businessId, serviceId, file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    throw new Error('Choose a JPG, PNG, or WebP image under 5 MB.');
  }
  if (!supabase) throw new Error('Supabase storage is not configured yet.');
  const details = await api.post(`/owner/businesses/${businessId}/upload`, {
    fileName: file.name, contentType: file.type, size: file.size, documentType: 'service', serviceId,
  });
  const { error } = await supabase.storage.from(details.bucket)
    .uploadToSignedUrl(details.path, details.token, file, { contentType: file.type });
  if (error) throw error;
}

function NewOwnerService({ businessId, onSaved }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const create = async (event) => {
    event.preventDefault(); setBusy(true);
    try {
      const result = await api.post(`/owner/businesses/${businessId}/services`, { name, price: Number(price) });
      setName(''); setPrice('');
      if (photo) {
        try {
          await uploadServiceImage(businessId, result.service.id, photo);
        } catch (error) {
          setPhoto(null); onSaved(); toast(`Service added, but its photo could not be uploaded: ${error.message}`, 'error'); return;
        }
      }
      setPhoto(null); onSaved(); toast('Service added');
    }
    catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  return <form className="card inline-form" onSubmit={create}><label>Add service<input required minLength={2} value={name} onChange={(event) => setName(event.target.value)}/></label><label>Price in ₹<input type="number" required min="0" max="1000000" value={price} onChange={(event) => setPrice(event.target.value)}/></label><label>Service photo (optional)<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => setPhoto(event.target.files?.[0] || null)}/></label><button className="primary-btn" disabled={busy}>{busy ? 'Adding…' : 'Add service'}</button></form>;
}

function BusinessHoursEditor({ business, onSaved }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hours, setHours] = useState([]);
  const toast = useToast();
  useEffect(() => {
    const savedHours = new Map((business.hours || []).map((hour) => [hour.day_of_week, hour]));
    setHours(Array.from({ length: 7 }, (_, dayOfWeek) => {
      const hour = savedHours.get(dayOfWeek);
      return { dayOfWeek, isClosed: hour?.is_closed ?? true, openTime: hour?.open_time?.slice(0, 5) || '09:00', closeTime: hour?.close_time?.slice(0, 5) || '18:00' };
    }));
  }, [business.id, business.hours]);
  const save = async (event) => {
    event.preventDefault(); setBusy(true);
    try { await api.put(`/owner/businesses/${business.id}/hours`, { hours }); onSaved(); setOpen(false); toast('Business hours saved'); }
    catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  return <section className="section"><div className="section-head"><h2>Business hours</h2><button className="ghost-btn" onClick={() => setOpen(!open)}>{open ? 'Cancel' : 'Edit hours'}</button></div>
    {open && <form className="card hours-form" onSubmit={save}>{hours.map((hour) => <div className="hours-row" key={hour.dayOfWeek}><b>{['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][hour.dayOfWeek]}</b><label className="check-label"><input type="checkbox" checked={hour.isClosed} onChange={(event) => setHours((old) => old.map((item) => item.dayOfWeek === hour.dayOfWeek ? { ...item, isClosed: event.target.checked } : item))}/> Closed</label>{!hour.isClosed && <><label>Opens<input type="time" required value={hour.openTime} onChange={(event) => setHours((old) => old.map((item) => item.dayOfWeek === hour.dayOfWeek ? { ...item, openTime: event.target.value } : item))}/></label><label>Closes<input type="time" required value={hour.closeTime} onChange={(event) => setHours((old) => old.map((item) => item.dayOfWeek === hour.dayOfWeek ? { ...item, closeTime: event.target.value } : item))}/></label></>}</div>)}<button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : 'Save hours'}</button></form>}
  </section>;
}

function Admin() {
  const [refresh, setRefresh] = useState(0);
  const metrics = useLoad('/admin/metrics', refresh);
  const businesses = useLoad('/admin/businesses', refresh);
  const orders = useLoad('/orders/admin', refresh);
  const [tab, setTab] = useState('businesses');
  const [filter, setFilter] = useState('');
  const toast = useToast();
  const moderation = async (business, verificationStatus) => {
    try {
      const result = await api.patch(`/admin/businesses/${business.id}/verification`, { verificationStatus });
      setRefresh((value) => value + 1);
      if (verificationStatus !== 'verified') {
        toast(`Business ${verificationStatus}`);
      } else if (result.announcementEmail.status === 'sent') {
        toast(`Business verified; announcement emailed to ${result.announcementEmail.sent} users`);
      } else if (result.announcementEmail.status === 'partial') {
        toast(`Business verified; announcement sent to ${result.announcementEmail.sent} of ${result.announcementEmail.recipients} users`, 'error');
      } else if (result.announcementEmail.status === 'failed') {
        toast('Business verified, but the announcement email failed. Check the server logs.', 'error');
      } else if (result.announcementEmail.status === 'not_configured') {
        toast('Business verified, but Gmail email is not configured.', 'error');
      } else if (result.announcementEmail.status === 'no_recipients') {
        toast('Business verified; no active users have a verified email address.');
      } else {
        toast('Business verified and published');
      }
    }
    catch (error) { toast(error.message, 'error'); }
  };
  const filtered = (businesses.data?.businesses || []).filter((item) => !filter || item.name.toLowerCase().includes(filter.toLowerCase()) || item.verificationStatus === filter);
  return <Shell><PageHead title="Admin dashboard" text="Moderate the marketplace and review real platform activity."/>
    {metrics.error ? <ErrorState message={metrics.error}/> : metrics.loading ? <Loading label="Loading platform metrics…"/> : <div className="stats-grid admin-stats">
      <Stat title="Users" value={metrics.data.metrics.users}/><Stat title="Customers" value={metrics.data.metrics.customers}/><Stat title="Business owners" value={metrics.data.metrics.owners}/><Stat title="Businesses" value={metrics.data.metrics.businesses}/><Stat title="Pending verification" value={metrics.data.metrics.pendingVerifications}/><Stat title="Verified businesses" value={metrics.data.metrics.verifiedBusinesses}/><Stat title="Online businesses" value={metrics.data.metrics.onlineBusinesses}/><Stat title="Orders today" value={metrics.data.metrics.ordersToday}/><Stat title="Total orders" value={metrics.data.metrics.totalOrders}/><Stat title="Completed revenue" value={money(metrics.data.metrics.completedRevenue)}/><Stat title="Open support" value={metrics.data.metrics.openSupport}/>
    </div>}
    <div className="chip-row admin-tabs">{[['businesses','Businesses'],['orders','Orders'],['users','Users'],['reviews','Reviews'],['activity','Audit log'],['categories','Categories'],['support','Support'],['jobs','Jobs'],['news','News'],['emergency','Emergency'],['settings','Settings']].map(([key,label]) => <button className={`chip ${tab === key ? 'active' : ''}`} key={key} onClick={() => setTab(key)}>{label}</button>)}</div>
    {tab === 'businesses' && <><label className="admin-search">Search or filter businesses<input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Name or status (pending / verified)"/></label>{businesses.loading ? <Loading/> : businesses.error ? <ErrorState message={businesses.error}/> : <div className="admin-list">{filtered.map((business) => <article className="card admin-row" key={business.id}><div><b>{business.name}</b><p>{business.category} · {business.area} · Owner: {business.ownerName}</p><span className={`status status-${business.verificationStatus?.toLowerCase()}`}>{business.verificationStatus}</span>{business.documents?.map((doc) => <button className="text-button" key={doc.id} onClick={async () => { try { const result = await api.get(`/admin/documents/${doc.id}/signed-url`); window.open(result.signedUrl, '_blank', 'noopener,noreferrer'); } catch (error) { toast(error.message, 'error'); } }}>View {doc.document_type}</button>)}</div><div className="action-row">{business.verificationStatus !== 'verified' && <button className="primary-btn" onClick={() => moderation(business,'verified')}>Approve</button>}{business.verificationStatus !== 'rejected' && <button className="ghost-btn" onClick={() => moderation(business,'rejected')}>Reject</button>}{business.verificationStatus !== 'suspended' && <button className="ghost-btn" onClick={() => moderation(business,'suspended')}>Suspend</button>}</div></article>)}</div>}</>}
    {tab === 'orders' && (orders.loading ? <Loading/> : orders.error ? <ErrorState message={orders.error}/> : <div className="order-list">{orders.data.orders.map((order) => <OrderCard key={order.id} order={order}/>)}</div>)}
    {tab === 'users' && <AdminUsers/>}
    {tab === 'reviews' && <AdminReviews/>}
    {tab === 'activity' && <AdminActivity/>}
    {tab === 'categories' && <AdminCategories/>}
    {tab === 'support' && <AdminSupport/>}
    {tab === 'jobs' && <AdminJobs/>}
    {tab === 'news' && <AdminNews/>}
    {tab === 'emergency' && <EmergencyAdmin/>}
    {tab === 'settings' && <AdminSettings/>}
  </Shell>;
}

function AdminUsers() {
  const [refresh, setRefresh] = useState(0);
  const users = useLoad('/admin/users', refresh);
  const toast = useToast();
  const toggle = async (user) => { try { await api.patch(`/admin/users/${user.id}/active`, { isActive: !user.is_active }); setRefresh((value) => value + 1); toast('Account status updated'); } catch (error) { toast(error.message,'error'); } };
  if (users.loading) return <Loading/>;
  if (users.error) return <ErrorState message={users.error}/>;
  return <div className="admin-list">{users.data.users.map((user) => <article className="card admin-row" key={user.id}><div><b>{user.full_name}</b><p>{user.phone} · {roleNames[user.role]}</p><span className={`status ${user.is_active ? 'status-verified' : 'status-suspended'}`}>{user.is_active ? 'Active' : 'Inactive'}</span></div>{user.role !== 'super_admin' && <button className="ghost-btn" onClick={() => toggle(user)}>{user.is_active ? 'Deactivate' : 'Activate'}</button>}</article>)}</div>;
}
function AdminActivity() {
  const result = useLoad('/admin/activity');
  if (result.loading) return <Loading/>;
  if (result.error) return <ErrorState message={result.error}/>;
  return result.data.activity.length ? <div className="notification-list">{result.data.activity.map((event) => <article className="card notification-card" key={event.id}><b>{event.action}</b><p>{event.entity_type} · {event.entity_id}</p><small>{new Date(event.created_at).toLocaleString()}</small></article>)}</div> : <EmptyState title="No admin actions yet" text="Moderation and other admin actions will be recorded here."/>;
}
function AdminReviews() {
  const [refresh, setRefresh] = useState(0);
  const result = useLoad('/admin/reviews', refresh);
  const toast = useToast();
  const setVisible = async (review, isVisible) => {
    try { await api.patch(`/admin/reviews/${review.id}`, { isVisible }); setRefresh((value) => value + 1); toast(isVisible ? 'Review restored' : 'Review hidden'); }
    catch (error) { toast(error.message, 'error'); }
  };
  if (result.loading) return <Loading/>;
  if (result.error) return <ErrorState message={result.error}/>;
  return result.data.reviews.length ? <div className="admin-list">{result.data.reviews.map((review) => <article className="card admin-row" key={review.id}><div><b>{review.businesses?.name} · {review.rating}/5</b><p>{review.comment || 'No comment provided.'}</p><small>{review.profiles?.full_name || 'Customer'} · {review.is_visible ? 'Visible' : 'Hidden'}</small></div><button className="ghost-btn" onClick={() => setVisible(review, !review.is_visible)}>{review.is_visible ? 'Hide review' : 'Restore review'}</button></article>)}</div> : <EmptyState title="No customer reviews" text="Verified post-service reviews will appear here for moderation."/>;
}
function AdminCategories() {
  const [refresh, setRefresh] = useState(0);
  const result = useLoad('/admin/categories', refresh);
  const [name, setName] = useState('');
  const toast = useToast();
  const add = async (event) => { event.preventDefault(); try { await api.post('/admin/categories', { name }); setName(''); setRefresh((value) => value + 1); toast('Category created'); } catch (error) { toast(error.message,'error'); } };
  const toggle = async (category) => { try { await api.patch(`/admin/categories/${category.id}`, { isActive: !category.is_active }); setRefresh((value) => value + 1); toast('Category updated'); } catch (error) { toast(error.message,'error'); } };
  return <>{result.loading ? <Loading/> : result.error ? <ErrorState message={result.error}/> : <div className="admin-list">{result.data.categories.map((category) => <article className="card admin-row" key={category.id}><b>{category.name}</b><button className="ghost-btn" onClick={() => toggle(category)}>{category.is_active ? 'Deactivate' : 'Activate'}</button></article>)}</div>}<form className="card inline-form" onSubmit={add}><label>New category<input required minLength={2} value={name} onChange={(event) => setName(event.target.value)}/></label><button className="primary-btn">Add category</button></form></>;
}
function AdminSupport() {
  const [refresh, setRefresh] = useState(0);
  const result = useLoad('/admin/support', refresh);
  const toast = useToast();
  const setStatus = async (request, status) => {
    try {
      const result = await api.patch(`/admin/support/${request.id}`, { status });
      setRefresh((value) => value + 1);
      if (result.emailNotification === 'sent') toast('Support request updated and email sent');
      else if (result.emailNotification === 'failed') toast('Support request updated, but its email could not be sent', 'error');
      else if (result.emailNotification === 'not_configured') toast('Support request updated, but email notifications are not configured', 'error');
      else if (result.emailNotification === 'no_recipient') toast('Support request updated; no email address is saved for this ticket', 'error');
      else toast('Support request updated');
    } catch (error) { toast(error.message,'error'); }
  };
  if (result.loading) return <Loading/>;
  if (result.error) return <ErrorState message={result.error}/>;
  return result.data.requests.length ? <div className="admin-list">{result.data.requests.map((request) => <article className="card admin-row support-row" key={request.id}><div><b>{request.subject}</b><p>{request.message}</p><small>{request.ticket_number} · {request.name} · {request.phone} · {request.status}</small></div><select value={request.status} onChange={(event) => setStatus(request, event.target.value)}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select></article>)}</div> : <EmptyState title="No support requests" text="Customer support tickets will appear here."/>;
}

function AdminJobs() {
  const [refresh, setRefresh] = useState(0);
  const jobs = useLoad('/admin/jobs', refresh);
  const applications = useLoad('/admin/job-applications', refresh);
  const [form, setForm] = useState({
    title: '', description: '', location: 'Ambernath', employmentType: 'full_time',
    wageMin: '', wageMax: '', wagePeriod: 'month', requirements: '', isActive: true,
  });
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.post('/admin/jobs', { ...form, wageMin: Number(form.wageMin), wageMax: Number(form.wageMax) });
      setForm({ title: '', description: '', location: 'Ambernath', employmentType: 'full_time', wageMin: '', wageMax: '', wagePeriod: 'month', requirements: '', isActive: true });
      setRefresh((value) => value + 1);
      toast('Job listing published');
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  const toggle = async (job) => {
    try {
      await api.patch(`/admin/jobs/${job.id}`, { isActive: !job.is_active });
      setRefresh((value) => value + 1);
      toast(job.is_active ? 'Job listing closed' : 'Job listing published');
    } catch (error) { toast(error.message, 'error'); }
  };
  const formatWage = (job) => `${money(job.wage_min)}–${money(job.wage_max)} / ${job.wage_period}`;
  const moderate = async (job, approvalStatus) => {
    try {
      await api.patch(`/admin/jobs/${job.id}`, { approvalStatus });
      setRefresh((value) => value + 1);
      toast(approvalStatus === 'approved' ? 'Job listing approved and published' : 'Job listing rejected');
    } catch (error) { toast(error.message, 'error'); }
  };
  return <section className="admin-list">
    <h2>Job openings</h2>
    {jobs.loading ? <Loading/> : jobs.error ? <ErrorState message={jobs.error}/> : jobs.data.jobs.map((job) =>
      <article className="card admin-row" key={job.id}><div><b>{job.title}</b><p>{job.location} · {formatWage(job)}</p><small>{job.approval_status === 'pending' ? 'Pending approval' : job.approval_status === 'rejected' ? 'Rejected' : job.is_active ? 'Published' : 'Closed'}</small></div><div className="action-row">{job.approval_status !== 'approved' && <button className="primary-btn" onClick={() => moderate(job, 'approved')}>Approve & publish</button>}{job.approval_status !== 'rejected' && !job.is_active && <button className="ghost-btn" onClick={() => moderate(job, 'rejected')}>Reject</button>}{job.approval_status === 'approved' && <button className="ghost-btn" onClick={() => toggle(job)}>{job.is_active ? 'Close listing' : 'Publish again'}</button>}</div></article>)}
    <form className="card inline-form job-admin-form" onSubmit={save}>
      <h3>Add a wage listing</h3>
      <label>Job title<input required minLength={3} maxLength={120} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })}/></label>
      <label>Description<textarea required minLength={10} maxLength={5000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })}/></label>
      <label>Location<input required value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })}/></label>
      <label>Employment type<select value={form.employmentType} onChange={(event) => setForm({ ...form, employmentType: event.target.value })}><option value="full_time">Full-time</option><option value="part_time">Part-time</option><option value="contract">Contract</option><option value="internship">Internship</option></select></label>
      <div className="job-wage-fields"><label>Minimum wage (₹)<input type="number" min="0" max="10000000" step="0.01" required value={form.wageMin} onChange={(event) => setForm({ ...form, wageMin: event.target.value })}/></label><label>Maximum wage (₹)<input type="number" min="0" max="10000000" step="0.01" required value={form.wageMax} onChange={(event) => setForm({ ...form, wageMax: event.target.value })}/></label><label>Per<select value={form.wagePeriod} onChange={(event) => setForm({ ...form, wagePeriod: event.target.value })}><option value="hour">Hour</option><option value="day">Day</option><option value="month">Month</option></select></label></div>
      <label>Requirements<textarea maxLength={3000} value={form.requirements} onChange={(event) => setForm({ ...form, requirements: event.target.value })}/></label>
      <label className="check-label"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })}/> Publish immediately</label>
      <button className="primary-btn" disabled={busy}>{busy ? 'Publishing…' : 'Create listing'}</button>
    </form>
    <h2>Applications</h2>
    {applications.loading ? <Loading/> : applications.error ? <ErrorState message={applications.error}/> : applications.data.applications.length ?
      applications.data.applications.map((application) => <article className="card admin-row" key={application.id}><div><b>{application.job_listings?.title || 'Job application'}</b><p>{application.name} · {application.phone}{application.email ? ` · ${application.email}` : ''}</p>{application.message && <p>{application.message}</p>}<small>{new Date(application.created_at).toLocaleString()}</small></div></article>) :
      <EmptyState title="No applications yet" text="New candidate applications will appear here."/>}
  </section>;
}

function AdminSettings() {
  const result = useLoad('/admin/settings');
  if (result.loading) return <Loading/>;
  if (result.error) return <ErrorState message={result.error}/>;
  const settings = result.data.settings;
  return <section className="admin-list">
    <p className="muted">Fee changes apply to new orders only. Existing orders keep their original price snapshots.</p>
    <AdminFeeSetting settingKey="platform_fee" label="Platform fee (₹)" value={settings.platform_fee}/>
    <AdminFeeSetting settingKey="delivery_fee" label="Delivery fee (₹)" value={settings.delivery_fee}/>
    <article className="card admin-row"><div><b>Service city</b><p>{settings.service_city || 'Ambernath'}</p></div></article>
  </section>;
}

function AdminFeeSetting({ settingKey, label, value }) {
  const [amount, setAmount] = useState(String(Number(value || 0)));
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api.patch(`/admin/settings/${settingKey}`, { value: Number(amount) });
      setAmount(String(Number(result.setting.value)));
      toast(`${label} updated`);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  return <form className="card inline-form" onSubmit={save}>
    <label>{label}<input type="number" min="0" max="100000" step="0.01" required value={amount} onChange={(event) => setAmount(event.target.value)}/></label>
    <button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : 'Save fee'}</button>
  </form>;
}

function BusinessUploads({ business }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const upload = async (kind, file) => {
    if (!file) return;
    const expectedImage = kind !== 'verification';
    if (file.size > (expectedImage ? 5 : 10) * 1024 * 1024 ||
      (expectedImage ? !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) : file.type !== 'application/pdf')) {
      toast(expectedImage ? 'Choose a JPG, PNG, or WebP image under 5 MB.' : 'Choose a PDF document under 10 MB.', 'error');
      return;
    }
    if (!supabase) { toast('Supabase storage is not configured yet.', 'error'); return; }
    setBusy(kind);
    try {
      const details = await api.post(`/owner/businesses/${business.id}/upload`, {
        fileName: file.name, contentType: file.type, size: file.size, documentType: kind,
      });
      const { error } = await supabase.storage.from(details.bucket).uploadToSignedUrl(details.path, details.token, file, { contentType: file.type });
      if (error) throw error;
      toast(kind === 'verification' ? 'Verification document uploaded' : 'Business image uploaded');
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(''); }
  };
  return <div className="card upload-card"><h3>Business profile photos and verification</h3>
    <p><strong>Verification:</strong> Upload a clear photo or scan of your Aadhaar card saved as a PDF (up to 10 MB). For privacy, use a masked Aadhaar copy where possible. The PDF is private and accessible only to you and platform administrators.</p>
    <p><strong>Shop photos:</strong> Upload one clear photo from outside and one from inside (JPG, PNG, or WebP, up to 5 MB each). Business profile photos are publicly visible.</p>
    <div className="upload-actions">
      <label className="upload-control">Upload logo<input type="file" accept="image/jpeg,image/png,image/webp" disabled={Boolean(busy)} onChange={(event) => upload('logo', event.target.files?.[0])}/></label>
      <label className="upload-control">Upload outside shop photo<input type="file" accept="image/jpeg,image/png,image/webp" disabled={Boolean(busy)} onChange={(event) => upload('cover', event.target.files?.[0])}/></label>
      <label className="upload-control">Upload inside shop photo<input type="file" accept="image/jpeg,image/png,image/webp" disabled={Boolean(busy)} onChange={(event) => upload('shop_inside', event.target.files?.[0])}/></label>
      <label className="upload-control">Upload Aadhaar PDF<input type="file" accept="application/pdf" disabled={Boolean(busy)} onChange={(event) => upload('verification', event.target.files?.[0])}/></label>
    </div>{busy && <p role="status">Uploading {busy}…</p>}
  </div>;
}

function SupportTickets() {
  const result = useLoad('/support/mine');
  if (result.loading) return <Loading label="Loading your support tickets…"/>;
  if (result.error) return <ErrorState message={result.error}/>;
  return <section className="section">
    <div className="section-head"><h2>Your support tickets</h2></div>
    {result.data.requests.length ? <div className="admin-list">{result.data.requests.map((request) =>
      <article className="card support-ticket-card" key={request.ticket_number}>
        <div className="support-ticket-heading"><b>{request.subject}</b><span className={`status status-${request.status}`}>{request.status.replace('_', ' ')}</span></div>
        <p>{request.message}</p><small>Ticket {request.ticket_number} · Updated {new Date(request.updated_at).toLocaleDateString()}</small>
      </article>)}</div> : <EmptyState title="No support tickets yet" text="Requests you submit while signed in will appear here with their latest status."/>}
  </section>;
}

function Support() {
  const { user } = useAuth();
  const contacts = useLoad('/public-config');
  const [form, setForm] = useState({ name: user?.name || '', phone: user?.phone || '', email: user?.email || '', subject: '', message: '' });
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [ticketNumber, setTicketNumber] = useState('');
  const [emailNotification, setEmailNotification] = useState('');
  const toast = useToast();
  const submit = async (event) => {
    event.preventDefault(); setBusy(true);
    try {
      const result = await api.post('/support', form);
      setTicketNumber(result.ticketNumber);
      setEmailNotification(result.emailNotification);
      setComplete(true);
      toast(result.emailNotification === 'sent' ? 'Support request sent; confirmation emailed' : 'Support request received');
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  return <Shell><PageHead title="Contact support" text="Send our team a message. We’ll follow up using the contact details you provide."/>
    {contacts.data && (contacts.data.supportEmail || contacts.data.supportPhone || contacts.data.supportWhatsApp) && <div className="card support-contacts"><b>Other ways to reach us</b>{contacts.data.supportEmail && <a href={`mailto:${contacts.data.supportEmail}`}>{contacts.data.supportEmail}</a>}{contacts.data.supportPhone && <a href={`tel:${contacts.data.supportPhone}`}>{contacts.data.supportPhone}</a>}{contacts.data.supportWhatsApp && <a href={`https://wa.me/${contacts.data.supportWhatsApp.replace(/\D/g, '')}?text=${encodeURIComponent('Hi, I need help from Ask Ambernath support.')}`} target="_blank" rel="noreferrer">Chat with support on WhatsApp</a>}</div>}
    <div className="quick-grid support-request-links"><Link className="quick" to="/suggestions"><span className="spark">✦</span><span><b>Suggestion</b><small>Share an idea with us</small></span></Link><Link className="quick" to="/requirements"><span className="spark">⌕</span><span><b>Request a service</b><small>Tell us what Ambernath needs</small></span></Link><Link className="quick" to="/jobs"><span className="spark">₹</span><span><b>Work with us</b><small>See paid job openings</small></span></Link></div>
    {complete ? <div className="card ticket-confirmation"><h2>Request received</h2><p>Your support ticket number is</p><strong>{ticketNumber}</strong><p>{emailNotification === 'sent' ? `A confirmation was emailed to ${form.email}. Ticket status updates will be emailed to you too.` : emailNotification === 'not_configured' ? 'Your ticket was saved, but support email is not configured yet. Keep this ticket number and check status here if you are signed in.' : 'Your ticket was saved, but its confirmation email could not be sent. Keep this ticket number and check status here if you are signed in.'} {user ? 'You can also check status below.' : 'Sign in before submitting future requests to see status in your account.'}</p><button className="primary-btn" type="button" onClick={() => { setComplete(false); setForm({ ...form, subject: '', message: '' }); }}>Send another request</button></div> :
      <form className="card auth-form" onSubmit={submit}><label>Name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}/></label><label>Phone<input required type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })}/></label><label>Email for ticket updates<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })}/><small>We’ll email your ticket number and status updates here.</small></label><label>Subject<input required minLength={3} value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })}/></label><label>Message<textarea required minLength={10} maxLength={5000} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })}/></label><button className="primary-btn" disabled={busy}>{busy ? 'Sending…' : 'Send message'}</button></form>}
    {user && <SupportTickets/>}
  </Shell>;
}

function RequestForm({ kind }) {
  const { user } = useAuth();
  const isSuggestion = kind === 'suggestion';
  const [form, setForm] = useState({ name: user?.name || '', phone: user?.phone || '', email: user?.email || '', service: '', area: '', message: '' });
  const [ticket, setTicket] = useState('');
  const [emailNotification, setEmailNotification] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    const subject = isSuggestion ? 'Suggestion' : `Service requirement: ${form.service}`;
    const message = isSuggestion ? form.message : `Area: ${form.area}\n\n${form.message}`;
    try {
      const result = await api.post('/support', { name: form.name, phone: form.phone, email: form.email, subject, message });
      setTicket(result.ticketNumber);
      setEmailNotification(result.emailNotification);
      toast(result.emailNotification === 'sent' ? 'Request submitted; confirmation emailed' : 'Request submitted');
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  return <Shell><PageHead title={isSuggestion ? 'Share a suggestion' : 'Request a service'} text={isSuggestion ? 'Help us improve the Ambernath community marketplace.' : 'Tell us which service or local business you would like to find.'}/>
    {ticket ? <div className="card ticket-confirmation"><h2>Thank you for reaching out</h2><p>Your ticket number is <strong>{ticket}</strong>. {emailNotification === 'sent' ? `A confirmation and future status updates will be emailed to ${form.email}.` : emailNotification === 'not_configured' ? 'Your ticket was saved, but support email is not configured yet. Save this number for your records.' : 'Your ticket was saved, but its confirmation email could not be sent. Save this number for your records.'} {user ? 'Track its status on the Contact support page.' : 'Save this number for your records.'}</p><Link className="primary-btn" to="/support">Contact support</Link></div> :
      <form className="card auth-form request-form" onSubmit={submit}>
        <label>Name<input required minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}/></label>
        <label>Phone<input required type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })}/></label>
        <label>Email for ticket updates<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })}/><small>We’ll email your ticket number and status updates here.</small></label>
        {!isSuggestion && <><label>Service you need<input required minLength={2} maxLength={120} value={form.service} onChange={(event) => setForm({ ...form, service: event.target.value })}/></label><label>Area in Ambernath<input required minLength={2} maxLength={80} value={form.area} onChange={(event) => setForm({ ...form, area: event.target.value })}/></label></>}
        <label>{isSuggestion ? 'Your suggestion' : 'More details'}<textarea required minLength={10} maxLength={5000} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })}/></label>
        <button className="primary-btn" disabled={busy}>{busy ? 'Sending…' : isSuggestion ? 'Send suggestion' : 'Send service request'}</button>
      </form>}
  </Shell>;
}

function Jobs() {
  const result = useLoad('/jobs');
  const { user } = useAuth();
  const [selectedJob, setSelectedJob] = useState(null);
  const [form, setForm] = useState({ name: user?.name || '', phone: user?.phone || '', email: user?.email || '', message: '' });
  const [complete, setComplete] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const apply = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.post('/jobs/applications', { jobId: selectedJob.id, ...form });
      setComplete(true);
      toast('Application submitted');
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  const wage = (job) => `${money(job.wage_min)}–${money(job.wage_max)} / ${job.wage_period}`;
  return <Shell><PageHead title="Work with Ask Ambernath" text="Explore paid openings and apply to join the team." action={<Link className="primary-btn" to={user ? '/jobs/post' : '/auth?next=%2Fjobs%2Fpost'}>Post a job</Link>}/>
    {selectedJob && !complete && <form className="card auth-form request-form" onSubmit={apply}><h2>Apply: {selectedJob.title}</h2><p>{wage(selectedJob)} · {selectedJob.location}</p>
      <label>Full name<input required minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}/></label>
      <label>Phone<input required type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })}/></label>
      <label>Email (optional)<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })}/></label>
      <label>Experience or note<textarea maxLength={2000} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })}/></label>
      <div className="action-row"><button type="button" className="ghost-btn" onClick={() => setSelectedJob(null)}>Cancel</button><button className="primary-btn" disabled={busy}>{busy ? 'Submitting…' : 'Submit application'}</button></div>
    </form>}
    {complete && <div className="card ticket-confirmation"><h2>Application received</h2><p>Thank you. The Ask Ambernath team will contact you using the details provided.</p></div>}
    {result.loading ? <Loading label="Loading job openings…"/> : result.error ? <ErrorState message={result.error}/> : result.data.jobs.length ?
      <div className="job-listings">{result.data.jobs.map((job) => <article className="card job-card" key={job.id}><div className="job-card-heading"><div><h2>{job.title}</h2><p>{job.location} · {job.employment_type.replace('_', ' ')}</p></div><strong>{wage(job)}</strong></div><p>{job.description}</p>{job.requirements && <p><b>Requirements:</b> {job.requirements}</p>}<button className="primary-btn" onClick={() => { setSelectedJob(job); setComplete(false); }}>Apply now</button></article>)}</div> :
      <EmptyState title="No open positions right now" text="Check back soon for paid opportunities with Ask Ambernath."/>}
  </Shell>;
}

function PostJob() {
  const { user } = useAuth();
  const [refresh, setRefresh] = useState(0);
  const listings = useLoad('/jobs/mine', refresh);
  const [form, setForm] = useState({
    title: '', description: '', location: 'Ambernath', employmentType: 'full_time',
    wageMin: '', wageMax: '', wagePeriod: 'month', requirements: '',
  });
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.post('/jobs', { ...form, wageMin: Number(form.wageMin), wageMax: Number(form.wageMax) });
      setForm({ title: '', description: '', location: 'Ambernath', employmentType: 'full_time', wageMin: '', wageMax: '', wagePeriod: 'month', requirements: '' });
      setRefresh((value) => value + 1);
      toast('Job submitted for admin approval');
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  if (!user) return <Shell><PageHead title="Post a job" text="Share your opening with people looking for work in Ambernath."/>
    <div className="card"><p>Sign in to add a job. New listings go live after admin approval.</p><Link className="primary-btn" to="/auth?next=%2Fjobs%2Fpost">Sign in to post a job</Link></div>
  </Shell>;
  if (!['customer', 'business_owner'].includes(user.role)) return <Shell><EmptyState title="Access restricted" text="Your account cannot post job listings."/></Shell>;
  return <Shell><PageHead title="Post a job" text="Add the role, requirements, location and pay. Your listing will be reviewed before it appears publicly."/>
    <form className="card inline-form job-admin-form" onSubmit={save}>
      <label>Job title<input required minLength={3} maxLength={120} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })}/></label>
      <label>Description<textarea required minLength={10} maxLength={5000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })}/></label>
      <label>Location<input required minLength={2} maxLength={120} value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })}/></label>
      <label>Employment type<select value={form.employmentType} onChange={(event) => setForm({ ...form, employmentType: event.target.value })}><option value="full_time">Full-time</option><option value="part_time">Part-time</option><option value="contract">Contract</option><option value="internship">Internship</option></select></label>
      <div className="job-wage-fields"><label>Minimum wage (₹)<input type="number" min="0" max="10000000" step="0.01" required value={form.wageMin} onChange={(event) => setForm({ ...form, wageMin: event.target.value })}/></label><label>Maximum wage (₹)<input type="number" min="0" max="10000000" step="0.01" required value={form.wageMax} onChange={(event) => setForm({ ...form, wageMax: event.target.value })}/></label><label>Per<select value={form.wagePeriod} onChange={(event) => setForm({ ...form, wagePeriod: event.target.value })}><option value="hour">Hour</option><option value="day">Day</option><option value="month">Month</option></select></label></div>
      <label>Requirements<textarea maxLength={3000} value={form.requirements} onChange={(event) => setForm({ ...form, requirements: event.target.value })}/></label>
      <button className="primary-btn" disabled={busy}>{busy ? 'Submitting…' : 'Submit for approval'}</button>
    </form>
    <section className="admin-list"><h2>Your job listings</h2>
      {listings.loading ? <Loading/> : listings.error ? <ErrorState message={listings.error}/> : listings.data.jobs.length ?
        listings.data.jobs.map((job) => <article className="card admin-row" key={job.id}><div><b>{job.title}</b><p>{job.location} · {money(job.wage_min)}–{money(job.wage_max)} / {job.wage_period}</p><small>{job.approval_status === 'pending' ? 'Pending admin approval' : job.approval_status === 'rejected' ? 'Not approved' : job.is_active ? 'Published' : 'Closed'}</small></div></article>) :
        <EmptyState title="No job listings yet" text="Your submitted job listings will appear here."/>}
    </section>
  </Shell>;
}

function LegalPage({ title, content }) {
  return <Shell><PageHead title={title} text="Starter policy text — the business owner must have this reviewed and completed before public launch."/><article className="card legal-copy">{content.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}</article></Shell>;
}
const legalContent = {
  terms: ['Ask Ambernath helps customers discover independent local businesses in Ambernath. Each listed business is responsible for its services, prices, availability, and fulfilment.', 'Ask Ambernath may charge a platform fee and, where applicable, a delivery fee on an order. The applicable fee amounts and the full order total are shown at checkout before the customer places the request. Fees are recorded in the order and apply to that order; changes to fee settings apply to future orders. If no fee is shown at checkout, no platform or delivery fee is charged for that order.', 'Orders and bookings are requests until accepted by the business. Any payment is made directly to the business using the method shown at checkout. Ask Ambernath does not claim that an offline payment has been received.', 'Users must provide accurate information and use the service lawfully. The platform may restrict accounts or listings to protect customers and local providers.', 'This generic starter text is not legal advice. The actual operating entity, governing law, dispute process, and final terms must be reviewed by qualified counsel before public launch.'],
  privacy: ['The platform uses account, contact, address, order, review, and support information to provide marketplace features and respond to requests.', 'Emergency requests may include contact details, hospital/pickup locations, and optional coordinates. These details are visible only to the requester, administrators, and an assigned authorized provider as applicable; do not enter medical records or unnecessary patient details.', 'Authentication and production data are hosted by Supabase. Access is restricted by role and row-level security. Do not submit sensitive information that is not needed to fulfil a service.', 'Users may contact support to request help with their information. Retention periods, controller identity, legal basis, and the final rights process must be completed by the actual operating entity before launch.', 'This generic starter text is not a substitute for a privacy-law review. Add the real legal entity and final contact details before public launch.'],
  cancellation: ['Customers may cancel an order while it is pending. After a business accepts or begins work, contact the business to discuss changes or cancellation.', 'Service quality, refunds, and any amount due are handled directly between the customer and the independent provider unless a separate written platform policy states otherwise.', 'This generic starter policy must be reviewed and adapted to the real business model and applicable consumer-protection law before launch.'],
};
function NotFound() { return <Shell><EmptyState title="Page not found" text="That Ask Ambernath page doesn’t exist." action={<Link className="primary-btn" to="/">Go to home</Link>}/></Shell>; }

function MetadataAndAnalytics() {
  const location = useLocation();
  useEffect(() => {
    const publicRoutes = {
      '/': 'Local services in Ambernath',
      '/explore': 'Explore Ambernath businesses',
      '/ask': 'Ask Ambernath',
      '/auth': 'Sign in or create an account',
      '/account': 'Your account',
      '/support': 'Contact support',
      '/jobs': 'Work with Ask Ambernath',
      '/emergency': 'Emergency services information',
      '/suggestions': 'Share a suggestion',
      '/requirements': 'Request a service',
      '/terms': 'Terms of service',
      '/privacy': 'Privacy policy',
      '/cancellation': 'Cancellation policy',
    };
    const pageName = publicRoutes[location.pathname] || (location.pathname.startsWith('/business/') ? 'Local business' : 'Ask Ambernath');
    document.title = `${pageName} | Ask Ambernath`;
    let canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) { canonical = document.createElement('link'); canonical.rel = 'canonical'; document.head.append(canonical); }
    canonical.href = `${window.location.origin}${location.pathname}`;
    const measurementId = import.meta.env.VITE_GA_MEASUREMENT_ID;
    if (import.meta.env.PROD && measurementId && !document.querySelector('[data-aa-analytics]')) {
      const script = document.createElement('script');
      script.async = true;
      script.dataset.aaAnalytics = 'true';
      script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
      document.head.append(script);
      window.dataLayer = window.dataLayer || [];
      window.gtag = function gtag() { window.dataLayer.push(arguments); };
      window.gtag('js', new Date());
      window.gtag('config', measurementId, { send_page_view: false });
    }
    if (import.meta.env.PROD && measurementId && window.gtag) {
      window.gtag('event', 'page_view', { page_path: location.pathname });
    }
  }, [location.pathname]);
  return null;
}

export default function App() {
  return <ToastProvider><MetadataAndAnalytics/><Routes>
    <Route path="/" element={<HomePage/>}/><Route path="/explore" element={<Require><Explore/></Require>}/><Route path="/ask" element={<Require><Ask/></Require>}/>
    <Route path="/emergency" element={<Shell><EmergencyHome/></Shell>}/><Route path="/emergency/blood" element={<Require><Shell><BloodRequestPage/></Shell></Require>}/><Route path="/emergency/blood/partner" element={<Require roles={['business_owner']}><Shell><BloodPartnerPanel/></Shell></Require>}/><Route path="/emergency/ambulance" element={<Require><Shell><AmbulanceRequestPage/></Shell></Require>}/><Route path="/emergency/requests" element={<Require><Shell><MyEmergencyRequests/></Shell></Require>}/><Route path="/emergency/provider" element={<Require roles={['business_owner']}><Shell><AmbulanceProviderPanel/></Shell></Require>}/>
    <Route path="/news" element={<Shell><NewsHome/></Shell>}/><Route path="/news/upload" element={<Require><Shell><NewsUpload/></Shell></Require>}/><Route path="/news/:id" element={<Shell><NewsDetail/></Shell>}/>
    <Route path="/account/news" element={<Require><Shell><MyNews/></Shell></Require>}/>
    <Route path="/admin/news" element={<Require roles={['admin','super_admin']}><Shell><AdminNews/></Shell></Require>}/>
    <Route path="/business/:slug" element={<Require><BusinessDetail/></Require>}/><Route path="/checkout" element={<Require roles={['customer']}><Checkout/></Require>}/>
    <Route path="/orders" element={<Require><Orders/></Require>}/><Route path="/orders/:id" element={<Require><OrderDetail/></Require>}/>
    <Route path="/account" element={<Require><Account/></Require>}/><Route path="/account/profile" element={<Require><ProfileSettings/></Require>}/><Route path="/account/security" element={<Require><PasswordSettings/></Require>}/><Route path="/account/password" element={<Require><PasswordSettings/></Require>}/><Route path="/account/addresses" element={<Require roles={['customer']}><AddressBook/></Require>}/>
    <Route path="/account/favorites" element={<Require roles={['customer']}><Favorites/></Require>}/><Route path="/account/notifications" element={<Require><Notifications/></Require>}/>
    <Route path="/auth" element={<AuthPage/>}/><Route path="/list-business" element={<Require roles={['business_owner']}><ListBusiness/></Require>}/>
    <Route path="/business" element={<Require roles={['business_owner']}><BusinessPortal/></Require>}/><Route path="/admin" element={<Require roles={['admin','super_admin']}><Admin/></Require>}/>
    <Route path="/support" element={<Require><Support/></Require>}/><Route path="/jobs" element={<Require><Jobs/></Require>}/><Route path="/jobs/post" element={<Require><PostJob/></Require>}/><Route path="/suggestions" element={<Require><RequestForm kind="suggestion"/></Require>}/><Route path="/requirements" element={<Require><RequestForm kind="requirement"/></Require>}/><Route path="/terms" element={<LegalPage title="Terms of service" content={legalContent.terms}/>}/>
    <Route path="/privacy" element={<LegalPage title="Privacy policy" content={legalContent.privacy}/>}/><Route path="/cancellation" element={<LegalPage title="Cancellation policy" content={legalContent.cancellation}/>}/>
    <Route path="*" element={<NotFound/>}/>
  </Routes></ToastProvider>;
}
