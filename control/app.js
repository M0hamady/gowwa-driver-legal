import {
  mergeCaptains, filterCaptains, stats, nearestWaitingRequest, distanceLabel,
  waitingRequests, requestRoute, featuredWaitingRequest,
  normalizeZones, normalizeLandmarks, enrichCaptains,
  captainInZone, requestInZone, zoneSummaries, initials,
  STATUS_AR, STATUS_COLOR, NOT_RECORDED,
  whatsappMessage, whatsappKinds, whatsappLink, findPhoneDeep,
  ROUTES, LOGIN_ROUTE, normalizeRoute, routeFromPathname, guardRoute, safeReturnTo,
  ORDER_STATUS_AR, filterOrders, clampZoom,
  normalizeMapLayers, toggleMapLayer,
  PERSISTENT_SESSION_KEY, PERSISTENT_RETURN_KEY,
  normalizePersistentSession, persistentSessionFromLogin, sessionNeedsRefresh,
  findCaptainNameDeep, requestCaptainName,
} from './logic.js';

const API = 'https://gowwa-backend.vercel.app';
const $ = (id) => document.getElementById(id);

function loadPersistentSession() {
  try {
    const saved = normalizePersistentSession(localStorage.getItem(PERSISTENT_SESSION_KEY));
    if (saved) return saved;
    // ترحيل جلسة النسخة القديمة مرة واحدة بدل ما نطلب الدخول من جديد.
    const legacyAccess = sessionStorage.getItem('gowwa-control-token') || '';
    if (legacyAccess) {
      const migrated = { access: legacyAccess, refresh: '' };
      localStorage.setItem(PERSISTENT_SESSION_KEY, JSON.stringify(migrated));
      sessionStorage.removeItem('gowwa-control-token');
      return migrated;
    }
  } catch {}
  return null;
}

let session = loadPersistentSession();
let token = session?.access || '';
let refreshPromise = null;

function savePersistentSession(nextSession) {
  session = normalizePersistentSession(nextSession);
  token = session?.access || '';
  try {
    if (session) localStorage.setItem(PERSISTENT_SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(PERSISTENT_SESSION_KEY);
    sessionStorage.removeItem('gowwa-control-token');
  } catch {}
  return session;
}

function rememberReturnTo(route) {
  try { localStorage.setItem(PERSISTENT_RETURN_KEY, safeReturnTo(route)); } catch {}
}

function takeReturnTo() {
  let saved = '/';
  try {
    saved = localStorage.getItem(PERSISTENT_RETURN_KEY)
      || sessionStorage.getItem('gowwa-control-return') || '/';
    localStorage.removeItem(PERSISTENT_RETURN_KEY);
    sessionStorage.removeItem('gowwa-control-return');
  } catch {}
  return safeReturnTo(saved);
}
let captains = [];
let waiting = [];
let allRequests = [];
let orderFilter = 'waiting';
let currentRoute = '/';
let zones = [];
let landmarks = [];
let filter = 'all';
let zoneFilter = 'all';
let selectedId = null;
let selectedRequestId = null;
let selectedRates = null;
let messageKind = 'auto';
let selectedPhone = null;
let map = null;
let captainLayer = null;
let zoneLayer = null;
let placeLayer = null;
let requestLayer = null;
let routeLayer = null;
const MAP_LAYERS_STORAGE_KEY = 'gowwa-control-map-layers-v1';
function loadMapLayers() {
  try { return normalizeMapLayers(localStorage.getItem(MAP_LAYERS_STORAGE_KEY)); }
  catch { return normalizeMapLayers(null); }
}
let mapLayers = loadMapLayers();
let lastLoadedAt = null;

async function rawApi(path, options = {}, useToken = true) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(useToken && token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.detail || data.message || 'حصلت مشكلة، حاول تاني.');
    err.status = res.status;
    throw err;
  }
  return data.data ?? data;
}

async function refreshPersistentSession() {
  if (!session?.refresh) return false;
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const data = await rawApi('/api/v1/accounts_roles/auth/token/refresh/', {
        method: 'POST',
        body: JSON.stringify({ refresh: session.refresh }),
      }, false);
      const nextSession = normalizePersistentSession({
        access: data.access || '',
        refresh: data.refresh || session.refresh,
      });
      if (!nextSession?.access) throw new Error('تجديد الجلسة ما كملش، حاول تاني.');
      savePersistentSession(nextSession);
      return true;
    })().finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

async function ensureFreshSession() {
  if (!sessionNeedsRefresh(session)) return Boolean(session);
  try {
    return await refreshPersistentSession();
  } catch (err) {
    // الشبكة واقعة ما تخرّجش محمد؛ الرفض الحقيقي من الباك إند بس هو اللي يخرّج.
    if (err.status === 401) throw err;
    return Boolean(session);
  }
}

async function api(path, options = {}) {
  const isAuthPath = path.includes('/auth/native/login/')
    || path.includes('/auth/token/refresh/');
  if (!isAuthPath && session?.refresh) await ensureFreshSession();
  try {
    return await rawApi(path, options, !isAuthPath);
  } catch (err) {
    if (isAuthPath || err.status !== 401 || !session?.refresh) throw err;
    await refreshPersistentSession();
    return rawApi(path, options);
  }
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function query() { return $('globalSearch').value.trim(); }

const PAGE_META = {
  '/': ['نظرة عامة', 'ملخص عمليات التوصيل دلوقتي'],
  '/map': ['الخريطة الحية', 'الكباتن والطلبات والمناطق والبوابات لحظة بلحظة'],
  '/captains': ['الكباتن', 'مين شغال ومين متاح ولوكيشنه فين'],
  '/orders': ['الطلبات', 'مستنية وشغالة وخلصت بمنين لفين'],
  '/areas': ['المناطق والأسعار', 'داتا المناطق وأسعارها من الباك إند'],
  '/whatsapp': ['رسائل واتساب', 'رسالة جاهزة حسب أحدث حالة، وانت اللي تبعت بنفسك'],
  '/settings': ['الإعدادات', 'الجلسة والتحديث واللي لسه ناقص بصراحة'],
};

function basePath() {
  const path = window.location.pathname;
  const controlAt = path.indexOf('/control');
  if (controlAt >= 0) return path.slice(0, controlAt + '/control'.length);
  for (const route of [...ROUTES.map((r) => r.path), LOGIN_ROUTE]) {
    if (route !== '/' && (path === route || path.endsWith(route))) return path.slice(0, -route.length);
  }
  return path.replace(/\/+$/, '');
}

function routeUrl(route) {
  const base = basePath();
  return route === '/' ? `${base}/` : `${base}${route}`;
}

function navigate(route, replace = false) {
  const target = normalizeRoute(route);
  const guarded = guardRoute(target, Boolean(session));
  if (!session && guarded.returnTo) rememberReturnTo(guarded.returnTo);
  const url = routeUrl(guarded.route);
  if (replace) history.replaceState({}, '', url); else history.pushState({}, '', url);
  renderRoute(guarded.route);
}

function renderMenu() {
  $('sideNav').innerHTML = ROUTES.map((r) => `
    <a class="side-link ${currentRoute === r.path ? 'on' : ''}" href="${routeUrl(r.path)}"
       data-route="${r.path}" ${currentRoute === r.path ? 'aria-current="page"' : ''}>
      <span aria-hidden="true">${r.icon}</span>${r.label}
      ${r.path === '/orders' && waiting.length ? `<b class="side-count">${waiting.length}</b>` : ''}
    </a>`).join('');
  document.querySelectorAll('[data-route]').forEach((el) => el.addEventListener('click', (e) => {
    e.preventDefault();
    closeDrawer();
    navigate(el.dataset.route);
  }));
}

function openDrawer() { $('sidebar').classList.add('open'); $('menuScrim').hidden = false; }
function closeDrawer() { $('sidebar').classList.remove('open'); $('menuScrim').hidden = true; }

function renderRoute(route) {
  const guarded = guardRoute(route, Boolean(session));
  if (!session && guarded.returnTo) rememberReturnTo(guarded.returnTo);
  currentRoute = guarded.route;
  const isLogin = currentRoute === LOGIN_ROUTE;
  $('loginView').hidden = !isLogin;
  $('appShell').hidden = isLogin;
  if (isLogin) return;
  const meta = PAGE_META[currentRoute] || PAGE_META['/'];
  $('pageTitle').textContent = meta[0];
  $('pageSubtitle').textContent = meta[1];
  document.title = `${meta[0]} — لوحة إدارة التوصيل`;
  const activeId = ROUTES.find((r) => r.path === currentRoute)?.id || 'overview';
  document.querySelectorAll('.page').forEach((page) => { page.hidden = page.dataset.page !== activeId; });
  renderMenu();
  if (activeId === 'overview' || activeId === 'map') {
    moveMapTo(activeId);
    renderMap();
    setTimeout(() => { if (map) { map.invalidateSize(); renderMap(); } }, 60);
  }
}

function visibleCaptains() {
  let rows = filterCaptains(captains, filter).filter((c) => captainInZone(c, zoneFilter));
  const q = query();
  if (q) rows = rows.filter((c) =>
    c.name.includes(q) || (c.zone?.zone?.name || '').includes(q) ||
    (c.nearestPlace?.place?.name || '').includes(q));
  return rows;
}

function visibleWaiting() {
  let rows = waiting.filter((r) => requestInZone(r, zoneFilter));
  const q = query();
  if (q) rows = rows.filter((r) =>
    String(r.id).includes(q) || (r.route_label_ar || '').includes(q) ||
    (r.pickup_text || '').includes(q) || (r.dropoff_text || '').includes(q) ||
    (r.origin_label_ar || '').includes(q) || (r.destination_label_ar || '').includes(q));
  return rows;
}

function visibleOrders() {
  let rows = filterOrders(allRequests, orderFilter).filter((r) => requestInZone(r, zoneFilter));
  const q = query();
  if (q) rows = rows.filter((r) =>
    String(r.id).includes(q) || (r.route_label_ar || '').includes(q) ||
    (r.pickup_text || '').includes(q) || (r.dropoff_text || '').includes(q) ||
    (r.origin_label_ar || '').includes(q) || (r.destination_label_ar || '').includes(q));
  return rows;
}

function featuredRequest() {
  return featuredWaitingRequest(visibleWaiting(), captains);
}

function activeRequest() {
  const rows = visibleWaiting();
  return rows.find((r) => String(r.id) === String(selectedRequestId))
    || featuredRequest()?.request || null;
}

function requestZonesLabel(r) {
  return r.route_label_ar
    || `${r.origin_label_ar || NOT_RECORDED} ← ${r.destination_label_ar || NOT_RECORDED}`;
}

function renderStats() {
  const s = stats(captains, waiting);
  const cards = [
    [s.workingNow, 'شغالين دلوقتي', 'متاحين أو في أوردر', '👥', ''],
    [s.busy, 'في أوردر', 'طلبات شغالة حالًا', '📋', ''],
    [s.available, 'متاحين', 'جاهزين للتعيين', '✓', ''],
    [s.locationClosed, 'لوكيشن مقفول', 'غير متاح حاليًا على الخريطة', '📍', 'warn'],
    [s.waiting, 'طلبات مستنية', 'تحتاج كابتن', '🛍️', 'warn'],
  ];
  $('stats').innerHTML = cards.map(([n, label, sub, icon, cls]) => `
    <div class="stat ${cls}"><div><div class="num">${n}</div><div class="label">${label}</div><small>${sub}</small></div><div class="icon">${icon}</div></div>`).join('');
}

function affiliationTag(c) {
  if (c.affiliation === 'affiliated') return '<span class="tag">تابع</span>';
  if (c.affiliation === 'free') return '<span class="tag free">حر</span>';
  return `<span class="tag unknown">تابع/حر: ${NOT_RECORDED}</span>`;
}

function zoneText(c) {
  if (!c.zone) return `المنطقة: ${NOT_RECORDED}`;
  return c.zone.inside ? c.zone.zone.name : `أقرب منطقة: ${c.zone.zone.name} · ${distanceLabel(c.zone.km)}`;
}

function placeText(c) {
  if (!c.nearestPlace) return `أقرب نقطة: ${NOT_RECORDED}`;
  const p = c.nearestPlace.place;
  return `أقرب نقطة: ${p.name} (${p.categoryAr}) · ${distanceLabel(c.nearestPlace.km)}`;
}

function renderZoneChips() {
  const summaries = zoneSummaries(zones, captains, waiting);
  const all = `<button class="zone-chip ${zoneFilter === 'all' ? 'on' : ''}" data-zone="all">
    <strong>كل المناطق</strong><small>${captains.length} كابتن · ${waiting.length} طلب مستني</small></button>`;
  $('zoneChips').innerHTML = all + summaries.map(({ zone, captains: n, available, waitingFrom }) => `
    <button class="zone-chip ${zoneFilter === zone.slug ? 'on' : ''}" data-zone="${esc(zone.slug)}">
      <strong>${esc(zone.name)}</strong>
      <small>${n} كابتن · ${available} متاح · ${waitingFrom} طلب منها</small>
    </button>`).join('');
  document.querySelectorAll('.zone-chip').forEach((el) => el.addEventListener('click', () => {
    zoneFilter = el.dataset.zone;
    renderAll();
    const z = zones.find((x) => x.slug === zoneFilter);
    if (map && z && z.lat != null) map.setView([z.lat, z.lng], z.zoom || 15);
  }));
  $('zoneStripNote').textContent = zones.length
    ? `${zones.length} منطقة من الباك إند بحدودها ومراكزها — دوس منطقة تفلتر الكباتن والطلبات`
    : `المناطق ${NOT_RECORDED} من الباك إند لسه.`;
}

function renderList() {
  const rows = visibleCaptains();
  $('captainCount').textContent = `${rows.length} كابتن`;
  if (!captains.length) {
    $('captainList').innerHTML = `<div class="empty">لسه ما اتسجلش كباتن توصيل معتمدين في الحساب ده.</div>`;
    return;
  }
  if (!rows.length) {
    $('captainList').innerHTML = `<div class="empty">${filter !== 'all'
      ? `تصنيف التابع والحر ${NOT_RECORDED} في الباك إند لسه، فمفيش حد يظهر هنا بصدق.`
      : 'مفيش كابتن مطابق للبحث أو المنطقة دي دلوقتي.'}</div>`;
    return;
  }
  $('captainList').innerHTML = rows.map((c) => {
    const near = nearestWaitingRequest(c, visibleWaiting());
    return `<button class="captain ${String(c.id) === String(selectedId) ? 'selected' : ''}" data-id="${c.id}">
      <span class="avatar ${c.status}">${esc(initials(c.name))}</span>
      <span>
        <span class="name">${esc(c.name)} ${affiliationTag(c)}</span>
        <small><i class="dot" style="background:${STATUS_COLOR[c.status]}"></i>${STATUS_AR[c.status]} · اللوكيشن ${c.locationOpen ? 'مفتوح' : 'مقفول'}</small>
        <small>📍 ${esc(zoneText(c))}</small>
        <small>${esc(placeText(c))}</small>
      </span>
      <span class="dist">${near ? distanceLabel(near.km) : '—'}</span>
    </button>`;
  }).join('');
  document.querySelectorAll('.captain').forEach((el) =>
    el.addEventListener('click', () => selectCaptain(el.dataset.id, true)));
}

function moveMapTo(pageId) {
  const wrap = $('mapWrap');
  const slot = pageId === 'overview' ? $('overviewMapSlot') : $('mapPageSlot');
  if (wrap && slot && wrap.parentElement !== slot) slot.appendChild(wrap);
  if (wrap) wrap.classList.toggle('overview-map', pageId === 'overview');
}

function setFullscreenButton() {
  const btn = $('fullscreenMap');
  if (!btn) return;
  const expanded = document.fullscreenElement === $('mapWrap') || $('mapWrap').classList.contains('map-expanded');
  btn.textContent = expanded ? '×' : '⛶';
  btn.title = expanded ? 'اطوي الخريطة وارجع' : 'تكبير الخريطة بملء الشاشة';
  btn.setAttribute('aria-label', btn.title);
}

async function toggleMapFullscreen() {
  const wrap = $('mapWrap');
  if (!wrap) return;
  try {
    if (document.fullscreenElement === wrap) await document.exitFullscreen();
    else if (wrap.classList.contains('map-expanded')) wrap.classList.remove('map-expanded');
    else if (wrap.requestFullscreen) await wrap.requestFullscreen();
    else wrap.classList.add('map-expanded');
  } catch {
    wrap.classList.toggle('map-expanded');
  }
  setFullscreenButton();
  setTimeout(() => { if (map) { map.invalidateSize(); renderMap(); } }, 80);
}

function renderMapLayerControls() {
  document.querySelectorAll('[data-map-layer]').forEach((btn) => {
    const on = mapLayers[btn.dataset.mapLayer] !== false;
    btn.classList.toggle('on', on);
    btn.classList.toggle('off', !on);
    btn.setAttribute('aria-pressed', String(on));
    btn.title = `${btn.dataset.layerLabel}: ${on ? 'شغال، دوس للإخفاء' : 'مقفول، دوس للإظهار'}`;
    const state = btn.querySelector('.layer-state');
    if (state) state.textContent = on ? 'شغال' : 'مقفول';
  });
}

function setMapLayer(key) {
  mapLayers = toggleMapLayer(mapLayers, key);
  try { localStorage.setItem(MAP_LAYERS_STORAGE_KEY, JSON.stringify(mapLayers)); } catch {}
  renderMapLayerControls();
  renderMap();
}

function ensureMap() {
  if (map || !window.L) return;
  map = L.map('map', { zoomControl: false }).setView([29.955, 31.58], 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap', maxZoom: 19,
  }).addTo(map);
  zoneLayer = L.layerGroup().addTo(map);
  placeLayer = L.layerGroup().addTo(map);
  requestLayer = L.layerGroup().addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  captainLayer = L.layerGroup().addTo(map);
}

function renderMap() {
  ensureMap();
  if (!map) return;
  [captainLayer, zoneLayer, placeLayer, requestLayer, routeLayer].forEach((l) => l && l.clearLayers());
  const points = [];

  if (mapLayers.zones) {
    for (const z of zones) {
      const active = zoneFilter === z.slug;
      if (z.polygon.length >= 3) {
        L.polygon(z.polygon, {
          color: active ? '#d99a00' : '#0b5d3b', weight: active ? 3 : 2,
          dashArray: '7 7', fillColor: active ? '#f2b705' : '#159a4c',
          fillOpacity: active ? 0.13 : 0.06,
        }).addTo(zoneLayer).bindTooltip(z.name, { sticky: true });
        z.polygon.forEach((p) => points.push(p));
      }
      if (z.lat != null && z.lng != null) {
        L.marker([z.lat, z.lng], {
          icon: L.divIcon({ className: '', html: `<div class="zone-label">${esc(z.name)}</div>`, iconSize: null }),
          interactive: false,
        }).addTo(zoneLayer);
      }
    }
  }

  for (const p of landmarks) {
    const isGate = p.category === 'gate';
    if ((isGate && !mapLayers.gates) || (!isGate && !mapLayers.landmarks)) continue;
      const icon = L.divIcon({
        className: '',
        html: `<div class="place-pin ${p.category === 'gate' ? 'gate' : ''}">${p.category === 'gate' ? '🚪' : '📍'}</div>`,
        iconSize: [30, 30], iconAnchor: [15, 15],
      });
      L.marker([p.lat, p.lng], { icon }).addTo(placeLayer)
        .bindTooltip(`${esc(p.name)} · ${esc(p.categoryAr)}${p.zone ? ` · ${esc(p.zone.name)}` : ''}`, { direction: 'top' });
  }

  const featured = featuredRequest();
  const active = activeRequest();
  for (const r of mapLayers.orders ? visibleWaiting() : []) {
    const route = requestRoute(r);
    const isFeatured = featured && String(featured.request.id) === String(r.id);
    const isActive = active && String(active.id) === String(r.id);
    const tooltip = `طلب #${r.id} · ${esc(requestZonesLabel(r))} · ${esc(r.price_egp || '—')} جنيه`;
    if (route.hasRoute) {
      L.polyline([route.pickup, route.dropoff], {
        color: isActive ? '#06402a' : isFeatured ? '#d99a00' : '#f2b705',
        weight: isActive ? 8 : isFeatured ? 7 : 4,
        opacity: isActive || isFeatured ? 1 : .75,
        dashArray: isActive ? null : '12 9',
        className: isFeatured ? 'request-route featured-route' : 'request-route',
      }).addTo(requestLayer).bindTooltip(tooltip, { direction: 'top', sticky: true })
        .on('click', () => selectRequest(r.id, false));
      points.push(route.pickup, route.dropoff);
    }
    if (route.pickup) {
      const icon = L.divIcon({
        className: '',
        html: `<div class="request-pin pickup ${isFeatured ? 'featured' : ''} ${isActive ? 'active' : ''}"><span>📦</span><b>#${r.id}</b></div>`,
        iconSize: [54, 40], iconAnchor: [27, 36],
      });
      L.marker(route.pickup, { icon, zIndexOffset: isActive ? 900 : isFeatured ? 800 : 500 })
        .addTo(requestLayer)
        .bindTooltip(`الاستلام · ${tooltip}<br>${esc(r.pickup_text || NOT_RECORDED)}`, { direction: 'top' })
        .on('click', () => selectRequest(r.id, false));
      points.push(route.pickup);
    }
    if (route.dropoff) {
      const icon = L.divIcon({
        className: '',
        html: `<div class="request-pin dropoff ${isFeatured ? 'featured' : ''} ${isActive ? 'active' : ''}"><span>🏁</span><b>#${r.id}</b></div>`,
        iconSize: [54, 40], iconAnchor: [27, 36],
      });
      L.marker(route.dropoff, { icon, zIndexOffset: isActive ? 900 : isFeatured ? 800 : 500 })
        .addTo(requestLayer)
        .bindTooltip(`التوصيل · ${tooltip}<br>${esc(r.dropoff_text || NOT_RECORDED)}`, { direction: 'top' })
        .on('click', () => selectRequest(r.id, false));
      points.push(route.dropoff);
    }
  }

  for (const c of mapLayers.captains ? visibleCaptains() : []) {
    if (c.lat == null || c.lng == null) continue;
    const first = c.name.trim().split(/\s+/)[0];
    const icon = L.divIcon({
      className: '',
      html: `<div class="pin" style="background:${STATUS_COLOR[c.status]}"><span>${esc(first)}</span></div>`,
      iconSize: [44, 44], iconAnchor: [22, 42],
    });
    L.marker([c.lat, c.lng], { icon }).addTo(captainLayer)
      .bindTooltip(`${esc(c.name)} · ${STATUS_AR[c.status]} · ${esc(zoneText(c))}`, { direction: 'top' })
      .on('click', () => selectCaptain(c.id, false));
    points.push([c.lat, c.lng]);
  }

  const selected = captains.find((c) => String(c.id) === String(selectedId));
  const near = selected ? nearestWaitingRequest(selected, visibleWaiting()) : null;
  if (mapLayers.captains && mapLayers.orders && selected && near && selected.lat != null) {
    const r = near.request;
    const pickup = [Number(r.pickup_lat), Number(r.pickup_lng)];
    L.polyline([[selected.lat, selected.lng], pickup], {
      color: '#06402a', weight: 5, dashArray: '10 8', opacity: .9,
    }).addTo(routeLayer).bindTooltip(
      `من ${esc(selected.name)} لاستلام طلب #${r.id} · ${distanceLabel(near.km)}`,
      { direction: 'top', sticky: true });
  }

  if (points.length && !renderMap.fitted) {
    map.fitBounds(points, { padding: [45, 45], maxZoom: 15 });
    renderMap.fitted = true;
  }
  renderMapLayerControls();
  $('mapUpdated').textContent = lastLoadedAt
    ? `آخر تحديث ${lastLoadedAt.toLocaleTimeString('ar-EG')}` : '';
  renderRequestMapCard();
}

function renderRequestMapCard() {
  const card = $('requestMapCard');
  if (!card) return;
  const featured = featuredRequest();
  const r = activeRequest();
  if (!r) { card.hidden = true; card.innerHTML = ''; return; }
  const route = requestRoute(r);
  const isFeatured = featured && String(featured.request.id) === String(r.id);
  card.hidden = false;
  card.innerHTML = `
    <div class="request-map-head">
      <strong>${isFeatured ? '⭐ الطلب الجاي المميز' : 'الطلب المختار'} · #${r.id}</strong>
      <span>${esc(r.price_egp || '—')} جنيه</span>
    </div>
    <p><b>منين:</b> ${esc(r.pickup_text || NOT_RECORDED)} · ${esc(r.origin_label_ar || NOT_RECORDED)}</p>
    <p><b>لفين:</b> ${esc(r.dropoff_text || NOT_RECORDED)} · ${esc(r.destination_label_ar || NOT_RECORDED)}</p>
    <small>${esc(requestZonesLabel(r))}${route.km != null ? ` · طريق الطلب ${distanceLabel(route.km)}` : ''}
      ${isFeatured && featured.reason === 'nearest'
        ? ` · الأقرب لـ${esc(featured.captain.name)} (${distanceLabel(featured.km)})`
        : isFeatured ? ' · أحدث طلب مستني' : ''}</small>
    ${route.missingLabel ? `<p class="request-missing">⚠️ ${esc(route.missingLabel)}، فالخط ما اترسمش كامل ومفيش مكان مخترع.</p>` : ''}`;
}

function selectRequest(id, focusMap) {
  selectedRequestId = id;
  renderRequests();
  renderMap();
  const r = waiting.find((x) => String(x.id) === String(id));
  if (!r || !map) return;
  const route = requestRoute(r);
  if (focusMap) {
    
    if (route.hasRoute) map.fitBounds([route.pickup, route.dropoff], { padding: [70, 70], maxZoom: 16 });
    else if (route.pickup || route.dropoff) map.setView(route.pickup || route.dropoff, Math.max(map.getZoom(), 15));
  }
}

function renderRequests() {
  const rows = visibleOrders();
  $('requestCount').textContent = `${rows.length} طلب`;
  if (!allRequests.length) {
    $('requestList').innerHTML = `<div class="empty">لسه ما اتسجلتش طلبات في الحساب ده.</div>`;
    return;
  }
  if (!rows.length) {
    $('requestList').innerHTML = `<div class="empty">مفيش طلبات في القسم ده مطابقة للبحث أو المنطقة دي.</div>`;
    return;
  }
  const featured = featuredRequest();
  const active = activeRequest();
  $('requestList').innerHTML = rows.map((r) => {
    const route = requestRoute(r);
    const isFeatured = featured && String(featured.request.id) === String(r.id);
    const isActive = active && String(active.id) === String(r.id);
    return `
    <button type="button" class="request-card ${isActive ? 'selected' : ''} ${isFeatured ? 'featured' : ''}" data-request-id="${r.id}">
      <span>
        <h3>${isFeatured ? '⭐ الطلب الجاي المميز · ' : ''}طلب #${r.id} · ${esc(requestZonesLabel(r))}</h3>
        <p><b>الاستلام:</b> ${esc(r.pickup_text || NOT_RECORDED)}<br>
           <b>التوصيل:</b> ${esc(r.dropoff_text || NOT_RECORDED)}
           ${r.description ? `<br>${esc(r.description)}` : ''}
           ${r.scheduled_for ? `<br>الميعاد: ${new Date(r.scheduled_for).toLocaleString('ar-EG')}` : ''}</p>
        <span class="request-meta">
          <span>من ${esc(r.origin_label_ar || NOT_RECORDED)}</span>
          <span>إلى ${esc(r.destination_label_ar || NOT_RECORDED)}</span>
          <span>${esc(ORDER_STATUS_AR[r.status] || 'حالة مش واضحة')}</span><span>${(r.bids || []).length} عرض وصل</span>${requestCaptainName(r) ? `<span>الكابتن: ${esc(requestCaptainName(r))}</span>` : r.status !== 'open' ? '<span>الكابتن: الاسم لسه ما اتسجلتش</span>' : ''}
          ${route.km != null ? `<span>طريق الطلب ${distanceLabel(route.km)}</span>` : ''}
          ${isFeatured && featured.reason === 'nearest'
            ? `<span>الأقرب لـ${esc(featured.captain.name)} · ${distanceLabel(featured.km)}</span>`
            : isFeatured ? '<span>أحدث طلب مستني</span>' : ''}
        </span>
        ${route.missingLabel
          ? `<span class="request-missing">⚠️ ${esc(route.missingLabel)}، فالخط ما اترسمش كامل على الخريطة ومفيش مكان مخترع.</span>`
          : '<span class="request-on-map">📍 دوس يبرز الطلب ويحرّك الخريطة لطريقه منين لفين</span>'}
      </span>
      <span class="request-price"><b>${esc(r.price_egp || '—')}</b>جنيه</span>
    </button>`;
  }).join('');
  document.querySelectorAll('.request-card').forEach((el) =>
    el.addEventListener('click', () => { selectedRequestId = el.dataset.requestId; navigate('/map'); selectRequest(selectedRequestId, true); }));
}

function renderZones() {
  const summaries = zoneSummaries(zones, captains, waiting);
  $('zoneCount').textContent = `${zones.length} منطقة`;
  if (!zones.length) {
    $('zoneList').innerHTML = `<div class="empty">المناطق ${NOT_RECORDED} من الباك إند لسه.</div>`;
    return;
  }
  $('zoneList').innerHTML = summaries.map(({ zone, captains: n, available, busy, waitingFrom, waitingTo, hasBoundary }) => `
    <button class="zone-row ${zoneFilter === zone.slug ? 'on' : ''}" data-zone="${esc(zone.slug)}">
      <span><h3>${esc(zone.name)}</h3>
      <p>${hasBoundary ? 'حدود مرسومة على الخريطة' : 'مركز منطقة من غير حدود مرسومة'}${zone.note ? ` · ${esc(zone.note)}` : ''}</p></span>
      <span class="zone-counts">
        <span>${n} كابتن</span><span>${available} متاح</span><span>${busy} في أوردر</span>
        <span>${waitingFrom} طلب منها</span><span>${waitingTo} طلب ليها</span>
      </span>
    </button>`).join('');
  document.querySelectorAll('.zone-row').forEach((el) => el.addEventListener('click', () => {
    zoneFilter = zoneFilter === el.dataset.zone ? 'all' : el.dataset.zone;
    renderAll();
    const z = zones.find((x) => x.slug === zoneFilter);
    if (map && z && z.lat != null) map.setView([z.lat, z.lng], z.zoom || 15);
  }));
}

function renderRates() {
  if (!selectedId) {
    $('ratesList').innerHTML = `<div class="empty">اختار كابتن عشان تشوف أسعار مناطقه الحقيقية من الباك إند.</div>`;
    return;
  }
  if (!selectedRates) {
    $('ratesList').innerHTML = `<div class="empty">أسعار مناطق الكابتن ده ${NOT_RECORDED} أو صلاحية قراءتها مش متاحة للحساب ده.</div>`;
    return;
  }
  const rates = selectedRates.rates || [];
  if (!rates.length) {
    $('ratesList').innerHTML = `<div class="empty">أسعار المناطق ${NOT_RECORDED} للكابتن ده.</div>`;
    return;
  }
  $('ratesList').innerHTML = rates.map((r) => `
    <div class="rate-row"><span>${esc(r.label_ar || `${r.origin_label_ar} ← ${r.destination_label_ar}`)}
      ${r.is_customized ? '<small>· سعر مخصص منه أو من الإدارة</small>' : '<small>· السعر الافتراضي</small>'}</span>
      <b>${esc(r.price_egp)} جنيه</b></div>`).join('');
}

function renderDetail() {
  const c = captains.find((x) => String(x.id) === String(selectedId));
  if (!c) {
    $('detailPanel').innerHTML = `<div class="empty">دوس على أي كابتن عشان تشوف حالته ومنطقته وأقرب نقطة وأقرب طلب له.</div>`;
    renderRates();
    return;
  }
  const near = nearestWaitingRequest(c, visibleWaiting());
  const r = near?.request;
  $('detailPanel').innerHTML = `
    <div class="detail-hero">
      <span class="avatar ${c.status}">${esc(initials(c.name))}</span>
      <div><h2>${esc(c.name)}</h2>${affiliationTag(c)}
      <small><i class="dot" style="background:${STATUS_COLOR[c.status]}"></i>${STATUS_AR[c.status]} · اللوكيشن ${c.locationOpen ? 'مفتوح' : 'مقفول'}</small>
      <small>${c.phone ? esc(c.phone) : `رقم الكابتن: ${NOT_RECORDED}`}</small></div>
    </div>
    <div class="kv-grid">
      <div class="kv"><span>المنطقة الحالية</span><strong>${esc(c.zone ? c.zone.zone.name : NOT_RECORDED)}</strong></div>
      <div class="kv"><span>أقرب نقطة</span><strong>${esc(c.nearestPlace ? c.nearestPlace.place.name : NOT_RECORDED)}</strong></div>
      <div class="kv"><span>المسافة لأقرب طلب</span><strong>${near ? distanceLabel(near.km) : NOT_RECORDED}</strong></div>
    </div>
    <div class="kv-grid">
      <div class="kv"><span>آخر لوكيشن</span><strong>${c.locationAt ? new Date(c.locationAt).toLocaleTimeString('ar-EG') : NOT_RECORDED}</strong></div>
      <div class="kv"><span>أوردرات شغالة</span><strong>${c.activeTaskCount}</strong></div>
      <div class="kv"><span>دقة المنطقة</span><strong>${c.zone ? (c.zone.inside ? 'جوه حدودها' : `الأقرب · ${distanceLabel(c.zone.km)}`) : NOT_RECORDED}</strong></div>
    </div>
    <div class="nearest">
      <h3>أقرب طلب مستني له ${r ? `<span class="tag">طلب #${r.id}</span>` : ''}</h3>
      ${r ? `<div class="route-line">
          <span><b>الاستلام:</b> ${esc(r.pickup_text || NOT_RECORDED)} · ${esc(r.origin_label_ar || '')}</span>
          <span><b>التوصيل:</b> ${esc(r.dropoff_text || NOT_RECORDED)} · ${esc(r.destination_label_ar || '')}</span>
        </div>
        <div class="request-meta"><span>${esc(r.price_egp || '—')} جنيه</span><span>${distanceLabel(near.km)}</span><span>${esc(r.route_label_ar || '')}</span></div>`
        : `<p class="note">${waiting.length ? 'مفيش طلب مستني له مكان استلام مرسوم قريب منه في الفلتر الحالي.' : 'مفيش طلبات مستنية دلوقتي.'}</p>`}
    </div>
    <div class="actions">
      <button class="btn whatsapp" id="detailWhatsapp" type="button">💬 رسالة واتساب حسب أحدث حالة</button>
    </div>
    <div class="actions">
      <button class="btn gold" disabled title="نقطة التعيين المباشر لسه مش موجودة في الباك إند">✓ تعيين مباشر</button>
      <button class="btn" disabled title="رقم الكابتن مش بييجي في نقطة الكباتن الحالية">📞 كلم الكابتن</button>
    </div>
    <p class="note">التعيين المباشر وتصنيف التابع/الحر لسه مش موجودين في نقاط الباك إند الحالية، فزرار التعيين واقف بصراحة لحد ما النقطة تتضاف.</p>`;
  const detailWhatsapp = $('detailWhatsapp');
  if (detailWhatsapp) detailWhatsapp.addEventListener('click', () => navigate('/whatsapp'));
  renderRates();
}

function renderOverview() {
  const featured = featuredRequest();
  const r = featured?.request;
  $('overviewFeatured').innerHTML = r ? `
    <div class="overview-featured">
      <strong>طلب #${r.id} · ${esc(requestZonesLabel(r))}</strong>
      <p><b>منين:</b> ${esc(r.pickup_text || NOT_RECORDED)}</p>
      <p><b>لفين:</b> ${esc(r.dropoff_text || NOT_RECORDED)}</p>
      <div class="request-meta"><span>${esc(r.price_egp || '—')} جنيه</span>
      ${featured.reason === 'nearest' ? `<span>الأقرب لـ${esc(featured.captain.name)} · ${distanceLabel(featured.km)}</span>` : '<span>أحدث طلب مستني</span>'}</div>
      <button class="btn gold" type="button" id="overviewOpenMap">شوف مكانه وطريقه على الخريطة</button>
    </div>` : `<div class="empty">مفيش طلب مستني دلوقتي. أول ما ييجي طلب هيبان هنا بمكانه وطريقه.</div>`;
  const openMap = $('overviewOpenMap');
  if (openMap) openMap.addEventListener('click', () => { selectedRequestId = r.id; navigate('/map'); selectRequest(r.id, true); });

  const available = captains.filter((c) => c.status === 'available').slice(0, 5);
  $('overviewCaptains').innerHTML = available.length ? available.map((c) => `
    <button class="mini-captain" type="button" data-overview-captain="${c.id}">
      <span class="avatar mini ${c.status}">${esc(initials(c.name))}</span>
      <span><strong>${esc(c.name)}</strong><small>${esc(zoneText(c))} · ${esc(placeText(c))}</small></span>
      <span class="tag">متاح</span>
    </button>`).join('') : `<div class="empty">مفيش كابتن متاح ولوكيشنه مفتوح دلوقتي.</div>`;
  document.querySelectorAll('[data-overview-captain]').forEach((el) => el.addEventListener('click', () => {
    selectCaptain(el.dataset.overviewCaptain, false); navigate('/captains');
  }));

  const latest = allRequests.slice(0, 5);
  $('overviewOrders').innerHTML = latest.length ? `
    <div class="orders-table">${latest.map((o) => `
      <button type="button" data-overview-order="${o.id}">
        <span><b>#${o.id}</b><small>${o.created_at ? new Date(o.created_at).toLocaleString('ar-EG') : NOT_RECORDED}</small></span>
        <span>${esc(requestZonesLabel(o))}<small>${esc(o.pickup_text || NOT_RECORDED)} ← ${esc(o.dropoff_text || NOT_RECORDED)}</small></span>
        <span class="tag ${o.status === 'open' ? 'free' : ''}">${esc(ORDER_STATUS_AR[o.status] || 'حالة مش واضحة')}${requestCaptainName(o) ? `<small>الكابتن: ${esc(requestCaptainName(o))}</small>` : ''}</span>
        <b>${esc(o.price_egp || '—')} جنيه</b>
      </button>`).join('')}</div>`
    : `<div class="empty">لسه ما اتسجلتش طلبات في الحساب ده.</div>`;
  document.querySelectorAll('[data-overview-order]').forEach((el) => el.addEventListener('click', () => {
    selectedRequestId = el.dataset.overviewOrder; navigate('/map'); selectRequest(selectedRequestId, true);
  }));
}

function renderWhatsapp() {
  const rows = visibleCaptains();
  $('whatsappCaptainList').innerHTML = rows.length ? rows.map((c) => `
    <button class="captain ${String(c.id) === String(selectedId) ? 'selected' : ''}" data-whatsapp-captain="${c.id}" type="button">
      <span class="avatar ${c.status}">${esc(initials(c.name))}</span>
      <span><span class="name">${esc(c.name)}</span>
      <small><i class="dot" style="background:${STATUS_COLOR[c.status]}"></i>${STATUS_AR[c.status]} · اللوكيشن ${c.locationOpen ? 'مفتوح' : 'مقفول'}</small>
      <small>📍 ${esc(zoneText(c))}</small></span>
    </button>`).join('') : `<div class="empty">مفيش كابتن مطابق دلوقتي.</div>`;
  document.querySelectorAll('[data-whatsapp-captain]').forEach((el) =>
    el.addEventListener('click', () => selectCaptain(el.dataset.whatsappCaptain, false)));

  const c = captains.find((x) => String(x.id) === String(selectedId));
  if (!c) {
    $('whatsappPanel').innerHTML = `<div class="empty">اختار كابتن عشان تجهز رسالة واتساب حسب أحدث حالة وطلب، وانت اللي تبعت بنفسك.</div>`;
    return;
  }
  const near = nearestWaitingRequest(c, visibleWaiting());
  const message = whatsappMessage(c, near, messageKind);
  const link = whatsappLink(selectedPhone || c.phone, message);
  $('whatsappPanel').innerHTML = `
    <div class="detail-hero">
      <span class="avatar ${c.status}">${esc(initials(c.name))}</span>
      <div><h2>${esc(c.name)}</h2>
      <small>${STATUS_AR[c.status]} · اللوكيشن ${c.locationOpen ? 'مفتوح' : 'مقفول'} · ${esc(zoneText(c))}</small>
      <small>${near ? `أقرب طلب #${near.request.id} على بعد ${distanceLabel(near.km)}` : 'مفيش طلب مستني قريب منه دلوقتي'}</small></div>
    </div>
    <div class="whatsapp-box flush">
      <h3>💬 رسالة واتساب جاهزة</h3>
      <small>بتتبني من أحدث حالة وطلب وبتتحدث مع تحديث اللوحة، وانت اللي تدوس تبعت بنفسك. مفيش إرسال تلقائي.</small>
      <div class="message-kinds">${whatsappKinds(c, near).map((k) =>
        `<button class="message-kind ${messageKind === k.id ? 'on' : ''}" data-kind="${k.id}" type="button">${k.label}</button>`).join('')}</div>
      <textarea id="whatsappText" rows="8" readonly>${esc(message)}</textarea>
      <div class="actions two">
        ${link ? `<a class="btn whatsapp" target="_blank" rel="noopener" href="${link}">ابعت واتساب بنفسك</a>`
          : `<button class="btn whatsapp" disabled title="رقم الكابتن مش جاي من الباك إند" type="button">ابعت واتساب بنفسك</button>`}
        <button class="btn" id="copyWhatsapp" type="button">انسخ الرسالة</button>
      </div>
      <p class="note">${selectedPhone || c.phone
        ? 'الزرار بيفتح واتساب بالرسالة جاهزة، وانت اللي تدوس إرسال.'
        : `رقم الكابتن ${NOT_RECORDED} من الباك إند لسه، فزرار الواتساب واقف بصراحة والرسالة جاهزة للنسخ.`}</p>
    </div>`;
  document.querySelectorAll('.message-kind').forEach((el) => el.addEventListener('click', () => {
    messageKind = el.dataset.kind; renderWhatsapp();
  }));
  const copyBtn = $('copyWhatsapp');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('whatsappText').value); copyBtn.textContent = 'اتنسخت ✓'; }
    catch { $('whatsappText').select(); copyBtn.textContent = 'حددها وانسخها'; }
  });
}

function renderRatesCaptainOptions() {
  const select = $('ratesCaptain');
  if (!select) return;
  select.innerHTML = `<option value="">اختار كابتن</option>` + captains.map((c) =>
    `<option value="${c.id}" ${String(c.id) === String(selectedId) ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}

function renderAll() {
  renderStats();
  renderZoneChips();
  renderList();
  renderMap();
  renderRequests();
  renderZones();
  renderDetail();
  renderOverview();
  renderWhatsapp();
  renderRatesCaptainOptions();
  renderMenu();
  $('settingsLastUpdate').textContent = lastLoadedAt ? lastLoadedAt.toLocaleString('ar-EG') : NOT_RECORDED;
}

async function loadRates(captainId) {
  selectedRates = null;
  selectedPhone = null;
  const [ratesRes, detailRes] = await Promise.allSettled([
    api(`/marketing/v1/drivers/${captainId}/delivery-zone-rates`),
    api(`/api/v1/transit_hub/driver/admin/drivers/${captainId}/`),
  ]);
  selectedRates = ratesRes.status === 'fulfilled' ? ratesRes.value : null;
  selectedPhone = detailRes.status === 'fulfilled' ? findPhoneDeep(detailRes.value) : null;
  const detailName = detailRes.status === 'fulfilled'
    ? findCaptainNameDeep(detailRes.value) : null;
  if (detailName) {
    const captain = captains.find((c) => String(c.id) === String(captainId));
    if (captain) { captain.name = detailName; captain.nameMissing = false; }
  }
  if (String(selectedId) === String(captainId)) {
    renderRates(); renderDetail(); renderWhatsapp(); renderRatesCaptainOptions();
    renderList(); renderMap(); renderOverview();
  }
}

function selectCaptain(id, focusMap) {
  selectedId = id;
  messageKind = 'auto';
  selectedPhone = null;
  renderList();
  renderDetail();
  renderWhatsapp();
  renderRatesCaptainOptions();
  renderMap();
  const c = captains.find((x) => String(x.id) === String(id));
  if (focusMap && map && c && c.lat != null) map.setView([c.lat, c.lng], Math.max(map.getZoom(), 15));
  loadRates(id);
}

async function loadBoard() {
  $('boardError').hidden = true;
  try {
    const [driversRes, liveRes, requestsRes, zonesRes, landmarksRes, adminRes] = await Promise.allSettled([
      api('/api/v1/marketing/external-orders/drivers/'),
      api('/api/v1/transit_hub/dispatch/live/'),
      api('/marketing/v1/delivery-requests?page=1&page_size=30'),
      api('/api/v1/map_geo/zones/'),
      api('/api/v1/map_geo/landmarks/?page_size=1000'),
      // مصدر احتياطي لاسم الكابتن الحقيقي لو نقطة الكباتن رجّعت اسم عام.
      api('/api/v1/transit_hub/driver/admin/finance/'),
    ]);
    if (driversRes.status === 'rejected' && driversRes.reason.status === 401) throw driversRes.reason;
    const drivers = driversRes.status === 'fulfilled' ? (driversRes.value.drivers || []) : [];
    const live = liveRes.status === 'fulfilled' ? (liveRes.value.couriers || []) : [];
    const requests = requestsRes.status === 'fulfilled' ? (requestsRes.value.requests || []) : [];
    zones = normalizeZones(zonesRes.status === 'fulfilled'
      ? (Array.isArray(zonesRes.value) ? zonesRes.value : zonesRes.value.results || []) : zones);
    landmarks = normalizeLandmarks(landmarksRes.status === 'fulfilled'
      ? (Array.isArray(landmarksRes.value) ? landmarksRes.value : landmarksRes.value.results || []) : [], zones);
    const adminRows = adminRes.status === 'fulfilled'
      ? (adminRes.value.results || adminRes.value.drivers || []) : [];
    captains = enrichCaptains(mergeCaptains(drivers, live, adminRows), zones, landmarks);
    allRequests = requests;
    waiting = waitingRequests(requests);
    lastLoadedAt = new Date();
    renderAll();
    $('lastUpdate').textContent = `آخر تحديث ${lastLoadedAt.toLocaleTimeString('ar-EG')}`;
    const failed = [driversRes, liveRes, requestsRes, zonesRes, landmarksRes].filter((x) => x.status === 'rejected');
    if (failed.length) {
      $('boardError').textContent = 'جزء من البيانات ما وصلش، واللي ظاهر هو آخر حاجة وصلتنا. دوس حدّث وحاول تاني.';
      $('boardError').hidden = false;
    }
    if (selectedId && captains.some((c) => String(c.id) === String(selectedId))) loadRates(selectedId);
  } catch (e) {
    if (e.status === 401) { logout('الجلسة انتهت، سجّل دخولك تاني عشان تكمل.', currentRoute); return; }
    $('boardError').textContent = e.message;
    $('boardError').hidden = false;
  }
}

function enterApp(route) {
  renderRoute(route || '/');
  loadBoard();
}

function logout(message = '', returnTo = null) {
  savePersistentSession(null);
  if (returnTo) rememberReturnTo(returnTo);
  history.replaceState({}, '', routeUrl(LOGIN_ROUTE));
  renderRoute(LOGIN_ROUTE);
  if (message) {
    $('loginError').textContent = message;
    $('loginError').hidden = false;
  }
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
    const nextSession = persistentSessionFromLogin(data);
    if (!nextSession?.access) throw new Error('الدخول ما كملش، حاول تاني.');
    savePersistentSession(nextSession);
    const returnTo = takeReturnTo();
    history.replaceState({}, '', routeUrl(returnTo));
    enterApp(returnTo);
  } catch (err) {
    $('loginError').textContent = err.status === 401 ? 'الرقم أو كلمة السر مش صح.' : err.message;
    $('loginError').hidden = false;
  } finally {
    $('loginBtn').disabled = false;
    $('loginBtn').textContent = 'دخول ←';
  }
});

document.querySelectorAll('[data-filter]').forEach((chip) => chip.addEventListener('click', () => {
  document.querySelectorAll('[data-filter]').forEach((x) => x.classList.remove('on'));
  chip.classList.add('on');
  filter = chip.dataset.filter;
  renderList();
}));
$('globalSearch').addEventListener('input', () => { renderList(); renderRequests(); renderOverview(); renderWhatsapp(); renderMap(); });
$('refreshBtn').addEventListener('click', loadBoard);
$('sideLogout').addEventListener('click', () => logout());
$('settingsLogout').addEventListener('click', () => logout());
$('settingsRefresh').addEventListener('click', loadBoard);
$('openMenu').addEventListener('click', openDrawer);
$('closeMenu').addEventListener('click', closeDrawer);
$('menuScrim').addEventListener('click', closeDrawer);
document.querySelectorAll('[data-order-filter]').forEach((chip) => chip.addEventListener('click', () => {
  document.querySelectorAll('[data-order-filter]').forEach((x) => x.classList.remove('on'));
  chip.classList.add('on');
  orderFilter = chip.dataset.orderFilter;
  renderRequests();
}));
$('ratesCaptain').addEventListener('change', (e) => {
  if (e.target.value) selectCaptain(e.target.value, false);
});
document.querySelectorAll('[data-map-layer]').forEach((btn) => {
  btn.addEventListener('click', () => setMapLayer(btn.dataset.mapLayer));
});
renderMapLayerControls();
$('fitMap').addEventListener('click', () => {
  renderMap.fitted = false;
  renderMap();
});
$('zoomInMap').addEventListener('click', () => {
  ensureMap();
  if (map) map.setZoom(clampZoom(map.getZoom(), 1, map.getMinZoom(), map.getMaxZoom()));
});
$('zoomOutMap').addEventListener('click', () => {
  ensureMap();
  if (map) map.setZoom(clampZoom(map.getZoom(), -1, map.getMinZoom(), map.getMaxZoom()));
});
$('fullscreenMap').addEventListener('click', toggleMapFullscreen);
document.addEventListener('fullscreenchange', () => {
  setFullscreenButton();
  setTimeout(() => { if (map) { map.invalidateSize(); renderMap(); } }, 80);
});

window.addEventListener('gowwa-leaflet-ready', () => renderMap());

window.addEventListener('popstate', () => {
  const route = routeFromPathname(window.location.pathname, basePath());
  const guarded = guardRoute(route, Boolean(session));
  if (guarded.redirected) history.replaceState({}, '', routeUrl(guarded.route));
  renderRoute(guarded.route);
});

const initialRoute = routeFromPathname(window.location.pathname, basePath());
const initialGuard = guardRoute(initialRoute, Boolean(session));
if (!session && initialGuard.returnTo) rememberReturnTo(initialGuard.returnTo);
if (initialGuard.redirected) history.replaceState({}, '', routeUrl(initialGuard.route));
renderRoute(initialGuard.route);
if (session) loadBoard();
setInterval(() => { if (session && !$('appShell').hidden) loadBoard(); }, 15000);
