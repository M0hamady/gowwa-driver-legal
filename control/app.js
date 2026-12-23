import {
  mergeCaptains, filterCaptains, stats, nearestWaitingRequest, distanceLabel,
  waitingRequests, requestRoute, featuredWaitingRequest,
  normalizeZones, normalizeLandmarks, enrichCaptains,
  captainInZone, requestInZone, zoneSummaries, initials,
  STATUS_AR, STATUS_COLOR, NOT_RECORDED,
  whatsappMessage, whatsappKinds, whatsappLink, findPhoneDeep,
} from './logic.js';

const API = 'https://gowwa-backend.vercel.app';
const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem('gowwa-control-token') || '';
let captains = [];
let waiting = [];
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
let showZones = true;
let showPlaces = true;
let lastLoadedAt = null;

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

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function query() { return $('globalSearch').value.trim(); }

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

function ensureMap() {
  if (map || !window.L) return;
  map = L.map('map', { zoomControl: true }).setView([29.955, 31.58], 13);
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

  if (showZones) {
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

  if (showPlaces) {
    for (const p of landmarks) {
      const icon = L.divIcon({
        className: '',
        html: `<div class="place-pin ${p.category === 'gate' ? 'gate' : ''}">${p.category === 'gate' ? '🚪' : '📍'}</div>`,
        iconSize: [30, 30], iconAnchor: [15, 15],
      });
      L.marker([p.lat, p.lng], { icon }).addTo(placeLayer)
        .bindTooltip(`${esc(p.name)} · ${esc(p.categoryAr)}${p.zone ? ` · ${esc(p.zone.name)}` : ''}`, { direction: 'top' });
    }
  }

  const featured = featuredRequest();
  const active = activeRequest();
  for (const r of visibleWaiting()) {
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

  for (const c of visibleCaptains()) {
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
  if (selected && near && selected.lat != null) {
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
    document.querySelector('.map-wrap')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (route.hasRoute) map.fitBounds([route.pickup, route.dropoff], { padding: [70, 70], maxZoom: 16 });
    else if (route.pickup || route.dropoff) map.setView(route.pickup || route.dropoff, Math.max(map.getZoom(), 15));
  }
}

function renderRequests() {
  const rows = visibleWaiting();
  $('requestCount').textContent = `${rows.length} طلب`;
  if (!waiting.length) {
    $('requestList').innerHTML = `<div class="empty">مفيش طلبات مستنية دلوقتي. أول ما ييجي طلب مفتوح هيظهر هنا بمنطقته وسعره.</div>`;
    return;
  }
  if (!rows.length) {
    $('requestList').innerHTML = `<div class="empty">مفيش طلب مستني مطابق للبحث أو المنطقة دي.</div>`;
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
          <span>${(r.bids || []).length} عرض وصل</span>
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
    el.addEventListener('click', () => selectRequest(el.dataset.requestId, true)));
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
    <div class="whatsapp-box">
      <h3>💬 رسالة واتساب جاهزة</h3>
      <small>بتتبني من أحدث حالة وطلب، وانت اللي تدوس تبعت بنفسك. مفيش إرسال تلقائي.</small>
      <div class="message-kinds">${whatsappKinds(c, near).map((k) =>
        `<button class="message-kind ${messageKind === k.id ? 'on' : ''}" data-kind="${k.id}">${k.label}</button>`).join('')}</div>
      <textarea id="whatsappText" rows="7" readonly>${esc(whatsappMessage(c, near, messageKind))}</textarea>
      <div class="actions two">
        ${whatsappLink(selectedPhone || c.phone, whatsappMessage(c, near, messageKind))
          ? `<a class="btn whatsapp" target="_blank" rel="noopener" href="${whatsappLink(selectedPhone || c.phone, whatsappMessage(c, near, messageKind))}">ابعت واتساب بنفسك</a>`
          : `<button class="btn whatsapp" disabled title="رقم الكابتن مش جاي من الباك إند">ابعت واتساب بنفسك</button>`}
        <button class="btn" id="copyWhatsapp" type="button">انسخ الرسالة</button>
      </div>
      <p class="note">${selectedPhone || c.phone
        ? 'الزرار بيفتح واتساب بالرسالة جاهزة، وانت اللي تدوس إرسال.'
        : `رقم الكابتن ${NOT_RECORDED} من الباك إند لسه، فزرار الواتساب واقف بصراحة والرسالة جاهزة للنسخ لحد ما الرقم ييجي في نقطة الكباتن أو تفاصيل الأدمن.`}</p>
    </div>
    <div class="actions">
      <button class="btn gold" disabled title="نقطة التعيين المباشر لسه مش موجودة في الباك إند">✓ تعيين مباشر</button>
      <button class="btn" disabled title="رقم الكابتن مش بييجي في نقطة الكباتن الحالية">📞 كلم الكابتن</button>
    </div>
    <p class="note">التعيين المباشر وتصنيف التابع/الحر لسه مش موجودين في نقاط الباك إند الحالية، فزرار التعيين واقف بصراحة لحد ما النقطة تتضاف.</p>`;
  document.querySelectorAll('.message-kind').forEach((el) => el.addEventListener('click', () => {
    messageKind = el.dataset.kind;
    renderDetail();
  }));
  const copyBtn = $('copyWhatsapp');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('whatsappText').value); copyBtn.textContent = 'اتنسخت ✓'; }
    catch { $('whatsappText').select(); copyBtn.textContent = 'حددها وانسخها'; }
  });
  renderRates();
}

function renderAll() {
  renderStats();
  renderZoneChips();
  renderList();
  renderMap();
  renderRequests();
  renderZones();
  renderDetail();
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
  if (String(selectedId) === String(captainId)) { renderRates(); renderDetail(); }
}

function selectCaptain(id, focusMap) {
  selectedId = id;
  messageKind = 'auto';
  selectedPhone = null;
  renderList();
  renderDetail();
  renderMap();
  const c = captains.find((x) => String(x.id) === String(id));
  if (focusMap && map && c && c.lat != null) map.setView([c.lat, c.lng], Math.max(map.getZoom(), 15));
  loadRates(id);
}

async function loadBoard() {
  $('boardError').hidden = true;
  try {
    const [driversRes, liveRes, requestsRes, zonesRes, landmarksRes] = await Promise.allSettled([
      api('/api/v1/marketing/external-orders/drivers/'),
      api('/api/v1/transit_hub/dispatch/live/'),
      api('/marketing/v1/delivery-requests?page=1&page_size=30'),
      api('/api/v1/map_geo/zones/'),
      api('/api/v1/map_geo/landmarks/?page_size=1000'),
    ]);
    if (driversRes.status === 'rejected' && driversRes.reason.status === 401) throw driversRes.reason;
    const drivers = driversRes.status === 'fulfilled' ? (driversRes.value.drivers || []) : [];
    const live = liveRes.status === 'fulfilled' ? (liveRes.value.couriers || []) : [];
    const requests = requestsRes.status === 'fulfilled' ? (requestsRes.value.requests || []) : [];
    zones = normalizeZones(zonesRes.status === 'fulfilled'
      ? (Array.isArray(zonesRes.value) ? zonesRes.value : zonesRes.value.results || []) : zones);
    landmarks = normalizeLandmarks(landmarksRes.status === 'fulfilled'
      ? (Array.isArray(landmarksRes.value) ? landmarksRes.value : landmarksRes.value.results || []) : [], zones);
    captains = enrichCaptains(mergeCaptains(drivers, live), zones, landmarks);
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
  $('liveBadge').hidden = false;
  loadBoard();
}

function logout() {
  token = '';
  sessionStorage.removeItem('gowwa-control-token');
  $('loginView').hidden = false;
  $('boardView').hidden = true;
  $('refreshBtn').hidden = true;
  $('logoutBtn').hidden = true;
  $('liveBadge').hidden = true;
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
    $('loginBtn').textContent = 'دخول اللوحة';
  }
});

document.querySelectorAll('.chip').forEach((chip) => chip.addEventListener('click', () => {
  document.querySelectorAll('.chip').forEach((x) => x.classList.remove('on'));
  chip.classList.add('on');
  filter = chip.dataset.filter;
  renderList();
}));
$('globalSearch').addEventListener('input', () => { renderList(); renderRequests(); renderMap(); });
$('refreshBtn').addEventListener('click', loadBoard);
$('logoutBtn').addEventListener('click', logout);
$('toggleZones').addEventListener('click', (e) => {
  showZones = !showZones;
  e.currentTarget.classList.toggle('on', showZones);
  renderMap();
});
$('togglePlaces').addEventListener('click', (e) => {
  showPlaces = !showPlaces;
  e.currentTarget.classList.toggle('on', showPlaces);
  renderMap();
});
$('fitMap').addEventListener('click', () => {
  renderMap.fitted = false;
  renderMap();
  document.querySelector('.map-wrap').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

if (token) showBoard();
setInterval(() => { if (token && !$('boardView').hidden) loadBoard(); }, 15000);
