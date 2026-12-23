import { mergeCaptains, filterCaptains, stats, nearestWaitingRequest, distanceLabel, waitingRequests, STATUS_AR, STATUS_COLOR, NOT_RECORDED } from './logic.js';

const API = 'https://gowwa-backend.vercel.app';
const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem('gowwa-control-token') || '';
let captains = [];
let waiting = [];
let filter = 'all';
let selectedId = null;
let map = null;
let markers = [];

async function api(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.detail || data.message || 'حصلت مشكلة، حاول تاني.');
    err.status = res.status;
    throw err;
  }
  return data.data ?? data;
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function renderStats() {
  const s = stats(captains, waiting);
  const cards = [
    [s.workingNow, 'شغالين دلوقتي', 'متاحين أو في أوردر'],
    [s.busy, 'في أوردر', 'طلبات شغالة حالًا'],
    [s.available, 'متاحين', 'جاهزين يستلموا طلبات'],
    [s.locationClosed, 'لوكيشن مقفول', 'مش ظاهرين على الخريطة'],
    [s.waiting, 'طلبات مستنية', 'مستنية كابتن'],
  ];
  $('stats').innerHTML = cards.map(([n, label, sub]) => `<div class="stat"><b>${n}</b><span>${label}</span><small>${sub}</small></div>`).join('');
}

function affiliationTag(c) {
  if (c.affiliation === 'affiliated') return '<span class="tag">تابع</span>';
  if (c.affiliation === 'free') return '<span class="tag">حر</span>';
  return `<span class="tag unknown">تابع/حر: ${NOT_RECORDED}</span>`;
}

function renderList() {
  const q = $('search').value.trim();
  let rows = filterCaptains(captains, filter);
  if (q) rows = rows.filter((c) => c.name.includes(q));
  if (!captains.length) {
    $('captainList').innerHTML = `<div class="empty">لسه ما اتسجلش كباتن توصيل معتمدين في الحساب ده.</div>`;
    return;
  }
  if (!rows.length) {
    $('captainList').innerHTML = `<div class="empty">${filter === 'all' ? 'مفيش كابتن بالاسم ده.' : `تصنيف التابع والحر ${NOT_RECORDED} في الباك إند لسه، فمفيش حد يظهر هنا بصدق.`}</div>`;
    return;
  }
  $('captainList').innerHTML = rows.map((c) => {
    const near = nearestWaitingRequest(c, waiting);
    return `<button class="captain ${String(c.id) === String(selectedId) ? 'selected' : ''}" data-id="${c.id}">
      <span class="row"><strong>${esc(c.name)}</strong>${affiliationTag(c)}</span>
      <small><i class="dot" style="background:${STATUS_COLOR[c.status]}"></i>${STATUS_AR[c.status]} · اللوكيشن ${c.locationOpen ? 'مفتوح' : 'مقفول'}</small>
      <small>أقرب طلب مستني: ${near ? distanceLabel(near.km) : NOT_RECORDED}</small>
    </button>`;
  }).join('');
  document.querySelectorAll('.captain').forEach((el) => el.addEventListener('click', () => selectCaptain(el.dataset.id)));
}

function ensureMap() {
  if (map || !window.L) return;
  map = L.map('map').setView([30.03, 31.47], 11);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(map);
}

function renderMap() {
  ensureMap();
  if (!map) return;
  markers.forEach((m) => m.remove());
  markers = [];
  const points = [];
  for (const c of captains) {
    if (c.lat == null || c.lng == null) continue;
    const icon = L.divIcon({
      className: '',
      html: `<div class="pin" style="background:${STATUS_COLOR[c.status]}"><span>🛵</span></div>`,
      iconSize: [34, 34], iconAnchor: [17, 32],
    });
    const marker = L.marker([c.lat, c.lng], { icon }).addTo(map)
      .bindTooltip(`${esc(c.name)} · ${STATUS_AR[c.status]}`, { direction: 'top' });
    marker.on('click', () => selectCaptain(c.id));
    markers.push(marker);
    points.push([c.lat, c.lng]);
  }
  if (points.length) map.fitBounds(points, { padding: [40, 40], maxZoom: 14 });
}

function selectCaptain(id) {
  selectedId = id;
  renderList();
  const c = captains.find((x) => String(x.id) === String(id));
  if (!c) return;
  if (map && c.lat != null) map.setView([c.lat, c.lng], Math.max(map.getZoom(), 14));
  const near = nearestWaitingRequest(c, waiting);
  const r = near?.request;
  $('detailPanel').innerHTML = `
    <div class="detail-head"><h2>${esc(c.name)}</h2>${affiliationTag(c)}</div>
    <div class="kv"><span>الحالة</span><strong>${STATUS_AR[c.status]}</strong></div>
    <div class="kv"><span>اللوكيشن</span><strong>${c.locationOpen ? 'مفتوح' : 'مقفول'}</strong></div>
    <div class="kv"><span>آخر لوكيشن</span><strong>${c.locationAt ? new Date(c.locationAt).toLocaleTimeString('ar-EG') : NOT_RECORDED}</strong></div>
    <div class="kv"><span>أوردرات شغالة</span><strong>${c.activeTaskCount}</strong></div>
    <div class="nearest"><strong>أقرب طلب مستني له</strong>
      ${r ? `<p>${esc(r.route_label_ar || '')}<br>${esc(r.pickup_text || '')} ← ${esc(r.dropoff_text || '')}<br>المسافة ${distanceLabel(near.km)} · السعر ${esc(r.price_egp || '')} جنيه</p>`
          : `<p>${waiting.length ? 'مفيش طلب مستني له مكان استلام مرسوم قريب منه.' : 'مفيش طلبات مستنية دلوقتي.'}</p>`}
    </div>
    <div class="actions">
      <button class="btn primary" disabled title="نقطة التعيين المباشر لسه مش موجودة في الباك إند">تعيين مباشر</button>
      <button class="btn" disabled title="رقم الكابتن مش بييجي في نقطة الكباتن الحالية">كلم الكابتن</button>
    </div>
    <p class="note">التعيين المباشر ورقم الكابتن وتصنيف التابع/الحر لسه مش موجودين في نقاط الباك إند الحالية، فالزرارين واقفين بصراحة لحد ما النقطة تتضاف، بدل ما يدوسوا على حاجة ما تحصلش.</p>`;
}

async function loadBoard() {
  $('boardError').hidden = true;
  try {
    const [driversRes, liveRes, requestsRes] = await Promise.allSettled([
      api('/api/v1/marketing/external-orders/drivers/'),
      api('/api/v1/transit_hub/dispatch/live/'),
      api('/marketing/v1/delivery-requests?page=1&page_size=30'),
    ]);
    if (driversRes.status === 'rejected' && driversRes.reason.status === 401) throw driversRes.reason;
    const drivers = driversRes.status === 'fulfilled' ? (driversRes.value.drivers || []) : [];
    const live = liveRes.status === 'fulfilled' ? (liveRes.value.couriers || []) : [];
    const requests = requestsRes.status === 'fulfilled' ? (requestsRes.value.requests || []) : [];
    captains = mergeCaptains(drivers, live);
    waiting = waitingRequests(requests);
    renderStats(); renderList(); renderMap();
    $('lastUpdate').textContent = `آخر تحديث ${new Date().toLocaleTimeString('ar-EG')}`;
    const failed = [driversRes, liveRes, requestsRes].filter((x) => x.status === 'rejected');
    if (failed.length) {
      $('boardError').textContent = 'جزء من البيانات ما وصلش، واللي ظاهر هو آخر حاجة وصلتنا. دوس حدّث وحاول تاني.';
      $('boardError').hidden = false;
    }
    if (selectedId) selectCaptain(selectedId);
  } catch (e) {
    if (e.status === 401) { logout(); return; }
    $('boardError').textContent = e.message;
    $('boardError').hidden = false;
  }
}

function showBoard() {
  $('loginView').hidden = true;
  $('boardView').hidden = false;
  $('refreshBtn').hidden = false;
  $('logoutBtn').hidden = false;
  loadBoard();
}

function logout() {
  token = '';
  sessionStorage.removeItem('gowwa-control-token');
  $('loginView').hidden = false;
  $('boardView').hidden = true;
  $('refreshBtn').hidden = true;
  $('logoutBtn').hidden = true;
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginError').hidden = true;
  $('loginBtn').disabled = true;
  $('loginBtn').textContent = 'ثواني…';
  try {
    const data = await api('/api/v1/accounts_roles/auth/native/login/', {
      method: 'POST',
      body: JSON.stringify({ phone: $('phone').value.trim(), password: $('password').value }),
    });
    token = data.access || data.token || '';
    if (!token) throw new Error('الدخول ما كملش، حاول تاني.');
    sessionStorage.setItem('gowwa-control-token', token);
    showBoard();
  } catch (err) {
    $('loginError').textContent = err.status === 401 ? 'الرقم أو كلمة السر مش صح.' : err.message;
    $('loginError').hidden = false;
  } finally {
    $('loginBtn').disabled = false;
    $('loginBtn').textContent = 'دخول';
  }
});

document.querySelectorAll('.chip').forEach((chip) => chip.addEventListener('click', () => {
  document.querySelectorAll('.chip').forEach((x) => x.classList.remove('on'));
  chip.classList.add('on');
  filter = chip.dataset.filter;
  renderList();
}));
$('search').addEventListener('input', renderList);
$('refreshBtn').addEventListener('click', loadBoard);
$('logoutBtn').addEventListener('click', logout);

if (token) showBoard();
setInterval(() => { if (token && !$('boardView').hidden) loadBoard(); }, 15000);
