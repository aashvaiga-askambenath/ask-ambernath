import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { BadgeCheck, Bell, Bookmark, Clock3, FileText, Heart, Image as ImageIcon, MapPin, MessageCircle, Newspaper, Share2, Upload } from 'lucide-react';
import { api, supabase } from './api';

const AREAS = ['Ambernath East', 'Ambernath West', 'Ambernath MIDC', 'Other Ambernath Areas'];

function Loading() {
  return <div className="loading-state"><span className="spinner"/>Loading…</div>;
}

function NewsShell({ title, text, action, children }) {
  return <>
    <div className="page-head"><div><h1>{title}</h1>{text && <p>{text}</p>}</div>{action}</div>
    {children}
  </>;
}

async function signedUpload(file, mediaType) {
  if (!supabase) throw new Error('Media storage is not configured');
  const details = await api.post('/news/upload', {
    fileName: file.name,
    contentType: file.type,
    size: file.size,
    mediaType,
  });
  const { error } = await supabase.storage.from(details.bucket).uploadToSignedUrl(details.path, details.token, file, {
    contentType: file.type,
  });
  if (error) throw error;
  return details.mediaId;
}

export function NewsHome() {
  const [params, setParams] = useSearchParams();
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState({ news: [], categories: [], loading: true, error: '' });
  const category = params.get('category') || '';
  const area = params.get('area') || '';
  const q = params.get('q') || '';
  useEffect(() => {
    let active = true;
    Promise.all([
      api.get(`/news?limit=30${category ? `&category=${encodeURIComponent(category)}` : ''}${area ? `&area=${encodeURIComponent(area)}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
      api.get('/news/categories'),
    ]).then(([feed, categories]) => {
      if (active) setData({ news: feed.news, categories: categories.categories, loading: false, error: '' });
    }).catch((error) => {
      if (active) setData((current) => ({ ...current, loading: false, error: error.message }));
    });
    return () => { active = false; };
  }, [category, area, q, refresh]);

  const setFilter = (key, value) => {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    setParams(next);
  };
  const share = async (article) => {
    const url = `${window.location.origin}/news/${article.id}`;
    if (navigator.share) await navigator.share({ title: article.headline, url });
    else if (navigator.clipboard) await navigator.clipboard.writeText(url);
  };

  return <NewsShell title="Ambernath News" text="Verified community reporting and official local updates." action={
    <div className="action-row"><Link className="primary-btn" to="/news/upload"><Upload size={15}/> Upload News</Link></div>
  }>
    <div className="news-search">
      <SearchBar initial={q} onSubmit={(value) => setFilter('q', value)}/>
    </div>
    <div className="chip-row news-category-row">
      <button className={`chip ${!category ? 'active' : ''}`} onClick={() => setFilter('category', '')}>All news</button>
      {data.categories.map((item) => <button className={`chip ${category === item.name ? 'active' : ''}`} key={item.id} onClick={() => setFilter('category', item.name)}>{item.name}</button>)}
    </div>
    <div className="chip-row">
      <button className={`chip ${!area ? 'active' : ''}`} onClick={() => setFilter('area', '')}>All areas</button>
      {AREAS.map((item) => <button className={`chip ${area === item ? 'active' : ''}`} key={item} onClick={() => setFilter('area', item)}>{item}</button>)}
    </div>
    {data.loading ? <Loading/> : data.error ? <div className="empty error-state"><h3>Could not load news</h3><p>{data.error}</p><button className="ghost-btn" onClick={() => setRefresh((value) => value + 1)}>Try again</button></div> :
      data.news.length ? <div className="news-feed">{data.news.map((article) => <article className="card news-card" key={article.id}>
        {article.isBreaking && <div className="breaking-label">BREAKING NEWS</div>}
        {article.media?.[0] ? <img className="news-cover" src={article.media[0].url} alt="" loading="lazy"/> : <div className="news-cover news-cover-placeholder"><ImageIcon size={32}/></div>}
        <div className="news-card-body">
          <div className="news-meta"><span>{article.category}</span><span><MapPin size={12}/>{article.location}</span></div>
          <h2>{article.headline}</h2>
          <p>{article.description}</p>
          <div className="news-byline"><span><BadgeCheck size={14}/> Admin approved</span><span><Clock3 size={13}/>{article.publishedAt ? new Date(article.publishedAt).toLocaleString() : ''}</span></div>
          <div className="news-actions">
            <button onClick={async () => { try { await api.post(`/news/${article.id}/like`); } catch (error) { if (error.code !== 'ALREADY_LIKED') alert(error.message); } }}><Heart size={16}/> Like</button>
            <button><MessageCircle size={16}/> Comment</button>
            <button onClick={() => share(article)}><Share2 size={16}/> Share</button>
            <button onClick={async () => { try { await api.put(`/news/${article.id}/bookmark`); } catch (error) { alert(error.message); } }}><Bookmark size={16}/> Save</button>
            <Link to={`/news/${article.id}`}>Read more</Link>
          </div>
        </div>
      </article>)}</div> :
      <div className="empty"><Newspaper size={28}/><h3>No published news yet</h3><p>Community submissions appear here after an administrator approves and publishes them.</p></div>}
  </NewsShell>;
}

function SearchBar({ initial, onSubmit }) {
  const [value, setValue] = useState(initial);
  useEffect(() => setValue(initial), [initial]);
  return <div className="news-search-inner"><input value={value} onChange={(event) => setValue(event.target.value)} placeholder="Search Ambernath news"/><button type="button" onClick={() => onSubmit(value.trim())}>Search</button></div>;
}

export function NewsDetail() {
  const { id: articleId } = useParams();
  const [article, setArticle] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get('/news?limit=50').then((data) => setArticle((data.news || []).find((item) => item.id === articleId) || null)).catch((reason) => setError(reason.message));
  }, [articleId]);
  if (error) return <div className="empty error-state"><h3>Could not open news</h3><p>{error}</p></div>;
  if (!article) return <Loading/>;
  return <NewsShell title={article.headline} text={`${article.category} · ${article.location}`}>
    {article.media?.map((item) => item.type === 'PHOTO'
      ? <img className="news-detail-media" key={item.id} src={item.url} alt={article.headline} loading="lazy"/>
      : <video className="news-detail-media" key={item.id} src={item.url} controls preload="metadata"/>)}
    <article className="card news-detail-copy"><p>{article.description}</p><div className="news-byline"><span><BadgeCheck size={14}/> Administrator reviewed</span><span>{article.publisher}</span></div></article>
  </NewsShell>;
}

export function NewsUpload() {
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState({ headline:'', categoryId:'', description:'', location:'', incidentAt:'', sourceReference:'', accuracyConfirmed:false });
  const [photos, setPhotos] = useState([]);
  const [videos, setVideos] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { api.get('/news/categories').then((data) => setCategories(data.categories)).catch((error) => setMessage(error.message)); }, []);
  const addFiles = (event, kind) => {
    const files = [...(event.target.files || [])];
    const limit = kind === 'photo' ? 10 : 50;
    const allowed = kind === 'photo' ? ['image/jpeg','image/png','image/webp'] : ['video/mp4','video/webm'];
    const valid = files.filter((file) => allowed.includes(file.type) && file.size <= limit * 1024 * 1024);
    if (valid.length !== files.length) setMessage(kind === 'photo' ? 'Please choose JPG, PNG, or WebP photos under 10 MB.' : 'Please choose MP4 or WebM videos under 50 MB.');
    if (kind === 'photo') setPhotos((current) => [...current, ...valid].slice(0, 5));
    else setVideos((current) => [...current, ...valid].slice(0, 3));
  };
  const submit = async (event) => {
    event.preventDefault();
    if (!photos.length) return setMessage('Please upload at least one photo.');
    if (!videos.length) return setMessage('Please upload at least one video.');
    if (!form.accuracyConfirmed) return setMessage('Please confirm that the submitted information is accurate.');
    setBusy(true); setMessage('');
    try {
      const mediaIds = [];
      for (const photo of photos) mediaIds.push(await signedUpload(photo, 'PHOTO'));
      for (const video of videos) mediaIds.push(await signedUpload(video, 'VIDEO'));
      await api.post('/news', {
        ...form,
        incidentAt: form.incidentAt ? new Date(form.incidentAt).toISOString() : null,
        mediaIds,
      });
      setMessage('News submitted successfully. It is awaiting admin review.');
      setForm({ headline:'', categoryId:'', description:'', location:'', incidentAt:'', sourceReference:'', accuracyConfirmed:false });
      setPhotos([]); setVideos([]);
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  };
  const ready = form.headline.trim() && form.categoryId && form.description.trim() && form.location.trim() && photos.length && videos.length && form.accuracyConfirmed;
  return <NewsShell title="Upload local news" text="Both a photo and video are required. Submissions become public only after admin approval.">
    <form className="card news-upload-form" onSubmit={submit}>
      <label>News headline<input required minLength={5} maxLength={180} value={form.headline} onChange={(event) => setForm({ ...form, headline:event.target.value })}/></label>
      <label>Category<select required value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId:event.target.value })}><option value="">Select category</option>{categories.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <label>Detailed description<textarea required minLength={20} maxLength={10000} value={form.description} onChange={(event) => setForm({ ...form, description:event.target.value })}/></label>
      <label>Area / location<select required value={form.location} onChange={(event) => setForm({ ...form, location:event.target.value })}><option value="">Select area</option>{AREAS.map((area) => <option key={area}>{area}</option>)}</select></label>
      <label>Incident date and time (optional)<input type="datetime-local" value={form.incidentAt} onChange={(event) => setForm({ ...form, incidentAt:event.target.value })}/></label>
      <label>Source / reference (optional)<input maxLength={1000} value={form.sourceReference} onChange={(event) => setForm({ ...form, sourceReference:event.target.value })}/></label>
      <div className="news-upload-grid">
        <label className="upload-drop">Photos (required)<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => addFiles(event,'photo')}/></label>
        <label className="upload-drop">Videos (required)<input type="file" accept="video/mp4,video/webm" multiple onChange={(event) => addFiles(event,'video')}/></label>
      </div>
      <div className="media-preview-row">{photos.map((file) => <div className="media-preview" key={`${file.name}-${file.size}`}><img src={URL.createObjectURL(file)} alt={file.name}/><button type="button" onClick={() => setPhotos((current) => current.filter((item) => item !== file))}>Remove</button></div>)}</div>
      <div className="media-preview-row">{videos.map((file) => <div className="media-preview" key={`${file.name}-${file.size}`}><video src={URL.createObjectURL(file)} controls/><button type="button" onClick={() => setVideos((current) => current.filter((item) => item !== file))}>Remove</button></div>)}</div>
      <label className="check-label"><input type="checkbox" checked={form.accuracyConfirmed} onChange={(event) => setForm({ ...form, accuracyConfirmed:event.target.checked })}/> I confirm that the information and media submitted by me are genuine and accurate to the best of my knowledge. I understand that misleading, fake, harmful or unauthorized content may be rejected or removed.</label>
      {message && <div className={message.includes('successfully') ? 'success-box' : 'error-box'}>{message}</div>}
      <button className="primary-btn" disabled={!ready || busy}>{busy ? 'Uploading…' : 'Submit News'}</button>
    </form>
  </NewsShell>;
}

export function MyNews() {
  const [result, setResult] = useState({ news: [], loading: true, error: '' });
  const [refresh, setRefresh] = useState(0);
  useEffect(() => { api.get('/news/my').then((data) => setResult({ news:data.news, loading:false, error:'' })).catch((error) => setResult({ news:[], loading:false, error:error.message })); }, [refresh]);
  const removePending = async (item) => {
    if (!window.confirm('Delete this pending news submission?')) return;
    try { await api.delete(`/news/${item.id}`); setRefresh((value) => value + 1); } catch (error) { alert(error.message); }
  };
  return <NewsShell title="My News" text="Track submissions and moderation decisions.">
    {result.loading ? <Loading/> : result.error ? <div className="error-box">{result.error}</div> :
      result.news.length ? <div className="admin-list">{result.news.map((item) => <article className="card admin-row" key={item.id}><div><b>{item.headline}</b><p>{item.category} · {item.location}</p><span className={`status status-${item.status.toLowerCase()}`}>{item.status.replaceAll('_',' ')}</span>{item.rejection_reason && <p>Reason: {item.rejection_reason}</p>}</div><div className="action-row">{item.status === 'PENDING_APPROVAL' && <button className="danger-btn" onClick={() => removePending(item)}>Delete pending submission</button>}{item.status === 'PUBLISHED' && <Link className="ghost-btn" to="/news">View published news</Link>}</div></article>)}</div> :
      <div className="empty"><FileText size={28}/><h3>No submissions yet</h3><p>Your submitted news will appear here.</p><Link className="primary-btn" to="/news/upload">Upload news</Link></div>}
  </NewsShell>;
}

export function AdminNews() {
  const [status, setStatus] = useState('PENDING_APPROVAL');
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState({ news: [], loading:true, error:'' });
  useEffect(() => { api.get(`/admin/news?status=${status}`).then((data) => setResult({ news:data.news, loading:false, error:'' })).catch((error) => setResult({ news:[], loading:false, error:error.message })); }, [status, refresh]);
  const moderate = async (item, nextStatus, reason = '') => {
    try { await api.patch(`/admin/news/${item.id}/status`, { status: nextStatus, reason }); setRefresh((value) => value + 1); }
    catch (error) { alert(error.message); }
  };
  return <NewsShell title="News moderation" text="Review both photographs and videos before approval." action={<Link className="ghost-btn" to="/news">View public news</Link>}>
    <div className="chip-row">{['PENDING_APPROVAL','APPROVED','PUBLISHED','REJECTED','NEEDS_MORE_INFORMATION','REMOVED','ARCHIVED','ALL'].map((item) => <button className={`chip ${status === item ? 'active':''}`} key={item} onClick={() => setStatus(item)}>{item.replaceAll('_',' ')}</button>)}</div>
    {result.loading ? <Loading/> : result.error ? <div className="error-box">{result.error}</div> : result.news.length ? <div className="admin-list">{result.news.map((item) => <article className="card news-admin-card" key={item.id}>
      <div><b>{item.headline}</b><p>{item.category} · {item.location}</p><p>{item.description}</p><small>Source: {item.source_reference || 'Not provided'} · Submitted {new Date(item.created_at).toLocaleString()}</small></div>
      <div className="news-admin-media">{item.media.map((media) => media.media_type === 'PHOTO' ? <img src={media.signedUrl} alt="" key={media.id}/> : <video src={media.signedUrl} controls key={media.id}/>)}</div>
      <div className="action-row">
        {item.status === 'PENDING_APPROVAL' && <><button className="primary-btn" onClick={() => moderate(item,'APPROVED')}>Approve</button><button className="ghost-btn" onClick={() => moderate(item,'NEEDS_MORE_INFORMATION','Please provide additional details or clearer evidence.')}>Request info</button><button className="danger-btn" onClick={() => { const reason = window.prompt('Reason for rejection'); if (reason) moderate(item,'REJECTED',reason); }}>Reject</button></>}
        {item.status === 'APPROVED' && <button className="primary-btn" onClick={() => moderate(item,'PUBLISHED')}>Publish</button>}
        {item.status === 'PUBLISHED' && <button className="danger-btn" onClick={() => moderate(item,'REMOVED','Removed by administrator')}>Remove</button>}
      </div>
    </article>)}</div> : <div className="empty"><Bell size={25}/><h3>No news in this section</h3></div>}
  </NewsShell>;
}
