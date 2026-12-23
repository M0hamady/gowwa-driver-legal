// منطق لوحة تحكم التوصيل — دوال نقية قابلة للاختبار.
// البيانات الحقيقية من باك إند جوّه:
// - كباتن التوصيل المعتمدين وحالتهم: external-orders/drivers
// - اللوكيشن الحي للمتاحين: dispatch/live
// - الطلبات المستنية بمناطق الانطلاق والوصول: delivery-requests
// - المناطق بحدودها ومراكزها: map_geo/zones
// - المعالم والبوابات الموثقة: map_geo/landmarks
// - أسعار مناطق الكابتن المختار: marketing drivers/<id>/delivery-zone-rates
// التابع/الحر والتعيين المباشر ورقم الكابتن مش في أي نقطة حالية،
// فبيفضلوا «لسه ما اتسجلتش» لحد ما الباك إند يضيفهم، من غير اختراع.

export const NOT_RECORDED = 'لسه ما اتسجلتش';

const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const GENERIC_CAPTAIN_NAMES = new Set(['كابتن جوّه', 'سائق جوّه', 'مندوب جوّه', 'إدارة جوّه']);

export function realCaptainName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return name && !GENERIC_CAPTAIN_NAMES.has(name) ? name : null;
}

export function captainNameFrom(...sources) {
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    const joined = [source.first_name, source.last_name]
      .filter((part) => typeof part === 'string' && part.trim()).join(' ');
    const candidates = [
      source.full_name, source.name, source.driver_name, source.captain_name,
      source.courier_name, joined,
      source.user?.full_name, source.user?.name,
      source.wizard_data?.full_name, source.answers?.full_name,
      source.driver?.full_name, source.driver?.name,
      source.captain?.full_name, source.captain?.name,
      source.courier?.full_name, source.courier?.name,
      source.fleet?.full_name, source.fleet?.name,
    ];
    for (const candidate of candidates) {
      const name = realCaptainName(candidate);
      if (name) return name;
    }
  }
  return null;
}

export function findCaptainNameDeep(value, depth = 0) {
  if (!value || depth > 4) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findCaptainNameDeep(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== 'object') return null;
  const direct = captainNameFrom(value);
  if (direct) return direct;
  for (const item of Object.values(value)) {
    const found = findCaptainNameDeep(item, depth + 1);
    if (found) return found;
  }
  return null;
}

export function requestCaptainName(request = {}) {
  const acceptedBid = (request.bids || []).find((bid) => bid.accepted);
  return captainNameFrom(acceptedBid, request)
    || realCaptainName(request.courier_name)
    || null;
}

export function mergeCaptains(drivers = [], liveCouriers = [], adminRows = []) {
  const liveById = new Map(liveCouriers.map((c) => [String(c.id), c]));
  const adminById = new Map(adminRows.map((row) => [
    String(row.fleet_id ?? row.driver_id ?? row.id), row,
  ]));
  return drivers.map((d) => {
    const live = liveById.get(String(d.id)) || null;
    const admin = adminById.get(String(d.id)) || null;
    const realName = captainNameFrom(d, live, admin);
    const lat = live ? num(live.lat) : null;
    const lng = live ? num(live.lng) : null;
    const hasLocation = lat != null && lng != null;
    const locationOpen = Boolean(live && live.live && hasLocation);
    const busy = Boolean(d.busy || d.is_busy || (d.active_task_count || 0) > 0);
    const available = Boolean(d.available || d.is_available);
    let status = 'offline';
    if (busy) status = 'busy';
    else if (available && locationOpen) status = 'available';
    else if (available) status = 'no_location';
    return {
      id: d.id,
      name: realName || 'الاسم لسه ما اتسجلتش',
      nameMissing: !realName,
      affiliation: d.affiliation || null,
      available,
      busy,
      activeTaskCount: d.active_task_count || 0,
      lat: hasLocation ? lat : null,
      lng: hasLocation ? lng : null,
      locationOpen,
      locationAt: (live && live.location_at) || d.location_at || null,
      phone: d.phone || null,
      status,
      zone: null,
      nearestPlace: null,
    };
  });
}

export const STATUS_AR = {
  available: 'متاح',
  busy: 'في أوردر',
  no_location: 'شغال واللوكيشن مقفول',
  offline: 'مش شغال',
};

export const STATUS_COLOR = {
  available: '#159a4c',
  busy: '#e8a100',
  no_location: '#d97706',
  offline: '#9aa5a0',
};

export function filterCaptains(captains, filter) {
  if (filter === 'affiliated') return captains.filter((c) => c.affiliation === 'affiliated');
  if (filter === 'free') return captains.filter((c) => c.affiliation === 'free');
  return captains;
}

export function stats(captains, waitingRequests) {
  return {
    workingNow: captains.filter((c) => c.available || c.busy).length,
    busy: captains.filter((c) => c.busy).length,
    available: captains.filter((c) => c.status === 'available').length,
    locationClosed: captains.filter((c) => !c.locationOpen).length,
    waiting: waitingRequests.length,
  };
}

export function haversineKm(aLat, aLng, bLat, bLng) {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function nearestWaitingRequest(captain, waitingRequests) {
  if (captain.lat == null || captain.lng == null) return null;
  let best = null;
  for (const r of waitingRequests) {
    const lat = num(r.pickup_lat);
    const lng = num(r.pickup_lng);
    if (lat == null || lng == null) continue;
    const km = haversineKm(captain.lat, captain.lng, lat, lng);
    if (!best || km < best.km) best = { request: r, km };
  }
  return best;
}

export function distanceLabel(km) {
  if (km == null || !Number.isFinite(km)) return NOT_RECORDED;
  if (km < 1) return `${Math.round(km * 1000)} م`;
  return `${km.toFixed(1)} كم`;
}

export function waitingRequests(requests = []) {
  return requests.filter((r) => r.status === 'open');
}

// ---- الطلب الجاي على الخريطة: مكانه وطريقه منين لفين ----
// الخط من إحداثيات الطلب الحقيقية بس. لو نقطة ناقصة أو بره الحدود
// ما تترسمش، ويتقال بصراحة أنهي نقطة لسه ما اتسجلتش.

function validPoint(latValue, lngValue) {
  const lat = num(latValue);
  const lng = num(lngValue);
  if (lat == null || lng == null) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return [lat, lng];
}

export function requestRoute(request = {}) {
  const pickup = validPoint(request.pickup_lat, request.pickup_lng);
  const dropoff = validPoint(request.dropoff_lat, request.dropoff_lng);
  const missing = [];
  if (!pickup) missing.push('مكان الاستلام');
  if (!dropoff) missing.push('مكان التوصيل');
  return {
    pickup,
    dropoff,
    hasPickup: Boolean(pickup),
    hasDropoff: Boolean(dropoff),
    hasRoute: Boolean(pickup && dropoff),
    km: pickup && dropoff ? haversineKm(pickup[0], pickup[1], dropoff[0], dropoff[1]) : null,
    missing,
    missingLabel: missing.length
      ? `${missing.join(' و')} لسه ما اتسجلش على الخريطة`
      : '',
  };
}

// الطلب الجاي المميز: الأقرب لمكان استلامه من كابتن متاح ولوكيشنه
// مفتوح، ولو مفيش كابتن بمكان معروف يبقى أحدث طلب مستني.
export function featuredWaitingRequest(waiting = [], captains = []) {
  if (!waiting.length) return null;
  let best = null;
  for (const captain of captains) {
    if (captain.status !== 'available' || captain.lat == null || captain.lng == null) continue;
    const near = nearestWaitingRequest(captain, waiting);
    if (near && (!best || near.km < best.km)) {
      best = { request: near.request, km: near.km, captain, reason: 'nearest' };
    }
  }
  if (best) return best;
  const latest = [...waiting].sort((a, b) => {
    const at = Date.parse(a.created_at || '') || 0;
    const bt = Date.parse(b.created_at || '') || 0;
    return bt - at || Number(b.id || 0) - Number(a.id || 0);
  })[0];
  return { request: latest, km: null, captain: null, reason: 'latest' };
}

// ---- المناطق والمعالم الحقيقية من الباك إند ----

export function normalizeZones(rows = []) {
  return rows
    .map((z) => ({
      id: z.id,
      slug: z.slug || '',
      name: z.name_ar || z.name_en || z.slug || '',
      parentId: z.parent ?? null,
      lat: num(z.center_lat),
      lng: num(z.center_lng),
      zoom: z.zoom || 15,
      polygon: Array.isArray(z.polygon_json)
        ? z.polygon_json.filter((p) => Array.isArray(p) && num(p[0]) != null && num(p[1]) != null)
            .map((p) => [Number(p[0]), Number(p[1])])
        : [],
      precision: z.location_precision || '',
      note: z.location_note || '',
      sortOrder: z.sort_order || 0,
    }))
    .filter((z) => z.name)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ar'));
}

export const LANDMARK_CATEGORY_AR = {
  gate: 'بوابة', mosque: 'مسجد', school: 'مدرسة', medical: 'مركز طبي',
  mall: 'مول', bus_stop: 'موقف باص', sports: 'رياضة', restaurant: 'مطعم',
  park: 'حديقة', club: 'نادي', hotel: 'فندق', fuel: 'بنزينة',
  church: 'كنيسة', office: 'مكتب', nursery: 'حضانة', other: 'معلم',
};

export function normalizeLandmarks(rows = [], zones = []) {
  const zoneById = new Map(zones.map((z) => [String(z.id), z]));
  return rows
    .map((p) => ({
      id: p.id,
      name: p.name_ar || '',
      category: p.category || 'other',
      categoryAr: LANDMARK_CATEGORY_AR[p.category] || 'معلم',
      zoneId: p.zone ?? null,
      zone: p.zone != null ? zoneById.get(String(p.zone)) || null : null,
      lat: num(p.lat),
      lng: num(p.lng),
    }))
    .filter((p) => p.name && p.lat != null && p.lng != null);
}

export function pointInPolygon(lat, lng, polygon = []) {
  if (!polygon.length) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const intersects = yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

// منطقة النقطة: جوه حد منطقة مرسومة الأول (الأصغر مساحة عند التداخل
// عشان الزون الفرعي يكسب الكومباوند الكبير)، ولو بره كل الحدود
// أقرب مركز منطقة بمسافته وبصراحة إنه الأقرب مش جوه.
export function zoneForPoint(lat, lng, zones = []) {
  if (lat == null || lng == null || !zones.length) return null;
  const containing = zones
    .filter((z) => z.polygon.length >= 3 && pointInPolygon(lat, lng, z.polygon))
    .sort((a, b) => a.polygon.length - b.polygon.length);
  if (containing.length) return { zone: containing[0], inside: true, km: 0 };
  let best = null;
  for (const z of zones) {
    if (z.lat == null || z.lng == null) continue;
    const km = haversineKm(lat, lng, z.lat, z.lng);
    if (!best || km < best.km) best = { zone: z, inside: false, km };
  }
  return best;
}

export function nearestLandmark(lat, lng, landmarks = []) {
  if (lat == null || lng == null || !landmarks.length) return null;
  let best = null;
  for (const p of landmarks) {
    const km = haversineKm(lat, lng, p.lat, p.lng);
    if (!best || km < best.km) best = { place: p, km };
  }
  return best;
}

export function enrichCaptains(captains, zones = [], landmarks = []) {
  return captains.map((c) => ({
    ...c,
    zone: zoneForPoint(c.lat, c.lng, zones),
    nearestPlace: nearestLandmark(c.lat, c.lng, landmarks),
  }));
}

// فلتر المنطقة: الكابتن بمنطقته الحالية، والطلب بمنطقة انطلاقه أو وصوله.
export function captainInZone(captain, zoneSlug) {
  if (!zoneSlug || zoneSlug === 'all') return true;
  return captain.zone?.zone?.slug === zoneSlug;
}

export function requestInZone(request, zoneSlug) {
  if (!zoneSlug || zoneSlug === 'all') return true;
  return request.origin_zone === zoneSlug || request.destination_zone === zoneSlug;
}

export function zoneSummaries(zones, captains, waiting) {
  return zones.map((zone) => {
    const inZone = captains.filter((c) => captainInZone(c, zone.slug));
    return {
      zone,
      captains: inZone.length,
      available: inZone.filter((c) => c.status === 'available').length,
      busy: inZone.filter((c) => c.busy).length,
      waitingFrom: waiting.filter((r) => r.origin_zone === zone.slug).length,
      waitingTo: waiting.filter((r) => r.destination_zone === zone.slug).length,
      hasBoundary: zone.polygon.length >= 3,
    };
  });
}

export function initials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'جوّه';
  return parts.slice(0, 2).map((p) => p[0]).join(' ');
}

// ---- رسائل واتساب ديناميك حسب أحدث حالة ----
// الرسالة بتتبني من البيانات الحقيقية الحالية بس، والأدمن هو اللي
// يدوس يبعت بنفسه. مفيش إرسال تلقائي ومفيش رقم مخترع.

export function whatsappMessage(captain, near = null, kind = 'auto') {
  const realName = captain.nameMissing ? null : realCaptainName(captain.name);
  const first = realName ? realName.split(/\s+/)[0] : 'كابتن';
  const zoneName = captain.zone?.zone?.name || null;
  const placeName = captain.nearestPlace?.place?.name || null;
  const where = zoneName ? `انت دلوقتي في ${zoneName}` : null;
  const nearPlace = placeName ? `وأقرب نقطة ليك ${placeName}` : null;

  const requestMessage = () => {
    if (!near?.request) return null;
    const r = near.request;
    return [
      `أهلًا ${first}، في طلب توصيل مستني قريب منك على جوّه.`,
      `طلب #${r.id}: من ${r.pickup_text || r.origin_label_ar || 'مكان الاستلام'} إلى ${r.dropoff_text || r.destination_label_ar || 'مكان التوصيل'}.`,
      r.route_label_ar ? `المناطق: ${r.route_label_ar}.` : null,
      r.price_egp ? `السعر ${r.price_egp} جنيه.` : null,
      `المسافة منك لمكان الاستلام حوالي ${distanceLabel(near.km)}.`,
      'لو مناسب ليك افتح تطبيق الدرايفر واعرض على الطلب، وقولي هنا لو هتاخده.',
    ].filter(Boolean).join('\n');
  };

  const workingMessage = () => [
    `أهلًا ${first}، شغال ولا لا دلوقتي؟`,
    captain.locationOpen
      ? 'شايف اللوكيشن بتاعك مفتوح، أكد لي إنك متاح تستلم طلبات.'
      : 'اللوكيشن بتاعك مش باين عندي دلوقتي، افتح التطبيق وفعّل اللوكيشن وخلّي نفسك متاح لو شغال.',
    where ? `${where}${nearPlace ? ` ${nearPlace}` : ''}.` : null,
    'رد عليا هنا عشان أعرف أوجه لك أقرب طلب.',
  ].filter(Boolean).join('\n');

  const busyMessage = () => [
    `أهلًا ${first}، متابعة سريعة على الأوردر اللي معاك.`,
    `عندك ${captain.activeTaskCount || 1} أوردر شغال دلوقتي${where ? ` و${where}` : ''}.`,
    'وصلت لفين؟ لو في أي مشكلة في الطريق أو مع العميل قولي على طول.',
  ].join('\n');

  const readyMessage = () => [
    `أهلًا ${first}، انت متاح دلوقتي على جوّه${where ? ` و${where}` : ''}${nearPlace ? ` ${nearPlace}` : ''}.`,
    'خليك جاهز وافتح التطبيق، أول طلب قريب منك هيوصلك على طول.',
    'لو هتقفل أو تتحرك من مكانك قولي.',
  ].filter(Boolean).join('\n');

  if (kind === 'request') return requestMessage() || workingMessage();
  if (kind === 'working') return workingMessage();
  if (kind === 'busy') return busyMessage();
  if (kind === 'ready') return readyMessage();

  // auto: أحدث حالة هي اللي تقرر.
  if (near?.request && captain.status === 'available') return requestMessage();
  if (captain.busy) return busyMessage();
  if (captain.status === 'available') return readyMessage();
  return workingMessage();
}

export function whatsappKinds(captain, near = null) {
  const kinds = [{ id: 'auto', label: 'حسب أحدث حالة' }];
  if (near?.request) kinds.push({ id: 'request', label: 'في طلب قريب' });
  kinds.push({ id: 'working', label: 'شغال ولا لا؟' });
  if (captain.busy) kinds.push({ id: 'busy', label: 'متابعة الأوردر' });
  if (captain.status === 'available') kinds.push({ id: 'ready', label: 'جاهزية' });
  return kinds;
}

export function normalizeWhatsappPhone(phone) {
  if (!phone) return null;
  let digits = String(phone).replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(2);
  if (digits.startsWith('20') && digits.length === 12) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `20${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('1')) return `20${digits}`;
  return null;
}

export function whatsappLink(phone, message) {
  const normalized = normalizeWhatsappPhone(phone);
  if (!normalized || !message) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export function findPhoneDeep(value, depth = 0) {
  if (!value || depth > 4) return null;
  if (Array.isArray(value)) {
    for (const item of value) { const found = findPhoneDeep(item, depth + 1); if (found) return found; }
    return null;
  }
  if (typeof value !== 'object') return null;
  for (const key of ['whatsapp_phone', 'phone', 'mobile', 'payout_phone', 'contact_phone']) {
    if (normalizeWhatsappPhone(value[key])) return value[key];
  }
  for (const item of Object.values(value)) {
    const found = findPhoneDeep(item, depth + 1);
    if (found) return found;
  }
  return null;
}

// ---- روتس لوحة الإدارة المحمية والمنيو ----
export const ROUTES = [
  { path: '/', id: 'overview', label: 'نظرة عامة', icon: '▦' },
  { path: '/map', id: 'map', label: 'الخريطة الحية', icon: '📍' },
  { path: '/captains', id: 'captains', label: 'الكباتن', icon: '👥' },
  { path: '/orders', id: 'orders', label: 'الطلبات', icon: '📋' },
  { path: '/areas', id: 'areas', label: 'المناطق والأسعار', icon: '🗺️' },
  { path: '/whatsapp', id: 'whatsapp', label: 'رسائل واتساب', icon: '💬' },
  { path: '/settings', id: 'settings', label: 'الإعدادات', icon: '⚙️' },
];
export const LOGIN_ROUTE = '/login';

export function normalizeRoute(value = '/') {
  let path = String(value || '/').split('?')[0].split('#')[0];
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/\/+$/, '') || '/';
  if (path === LOGIN_ROUTE) return LOGIN_ROUTE;
  return ROUTES.some((r) => r.path === path) ? path : '/';
}

export function routeFromPathname(pathname = '/', basePath = '') {
  let path = String(pathname || '/');
  if (basePath && path.startsWith(basePath)) path = path.slice(basePath.length) || '/';
  return normalizeRoute(path);
}

export function guardRoute(route, authenticated) {
  const target = normalizeRoute(route);
  if (!authenticated && target !== LOGIN_ROUTE) {
    return { route: LOGIN_ROUTE, returnTo: target, redirected: true };
  }
  if (authenticated && target === LOGIN_ROUTE) {
    return { route: '/', returnTo: null, redirected: true };
  }
  return { route: target, returnTo: null, redirected: false };
}

export function safeReturnTo(value) {
  const route = normalizeRoute(value || '/');
  return route === LOGIN_ROUTE ? '/' : route;
}

// تسجيل الدخول مرة واحدة: الجلسة تتحفظ دايمًا في المتصفح،
// والباك إند بيدي تجديد جلسة فبنحدّث الدخول من غير ما نطلب كلمة السر تاني.
export const PERSISTENT_SESSION_KEY = 'gowwa-control-session-v1';
export const PERSISTENT_RETURN_KEY = 'gowwa-control-return-v1';

export function normalizePersistentSession(value) {
  let parsed = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { parsed = null; }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const access = typeof parsed.access === 'string' ? parsed.access.trim() : '';
  const refresh = typeof parsed.refresh === 'string' ? parsed.refresh.trim() : '';
  if (!access && !refresh) return null;
  return { access, refresh };
}

export function persistentSessionFromLogin(data = {}) {
  return normalizePersistentSession({
    access: data.access || data.token || '',
    refresh: data.refresh || '',
  });
}

export function accessTokenExpiryMs(access = '') {
  const parts = String(access || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
      .padEnd(Math.ceil(parts[1].length / 4) * 4, '=');
    const payload = JSON.parse(globalThis.atob(base64));
    return Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function sessionNeedsRefresh(session, nowMs = Date.now(), skewMs = 60000) {
  const normalized = normalizePersistentSession(session);
  if (!normalized?.refresh) return false;
  if (!normalized.access) return true;
  const expiresAt = accessTokenExpiryMs(normalized.access);
  return expiresAt == null || expiresAt <= nowMs + skewMs;
}

// حالات الطلبات الحقيقية من الباك إند، مترجمة ومجمعة للعرض بس.
export const ORDER_STATUS_AR = {
  open: 'مستني كابتن',
  assigned: 'تم الإسناد',
  store_handed: 'استلم ومتحرك',
  courier_arrived: 'وصل للعميل',
  driver_arrived: 'وصل للعميل',
  passenger_boarded: 'العميل ركب',
  ride_finished: 'المشوار خلص',
  customer_received: 'العميل استلم',
  collected: 'تم التحصيل',
  problem_reported: 'مشكلة أثناء التوصيل',
  returning_to_store: 'راجع للمحل',
  returned_to_store: 'المحل استلم الإرجاع',
  cancelled: 'ملغي',
};

export function orderGroup(request = {}) {
  if (request.status === 'open') return 'waiting';
  if (['customer_received', 'collected', 'ride_finished', 'returned_to_store', 'cancelled'].includes(request.status)) return 'done';
  return 'active';
}

export function filterOrders(requests = [], group = 'waiting') {
  if (group === 'all') return requests;
  return requests.filter((r) => orderGroup(r) === group);
}

// تكبير الخريطة: الزوم يفضل جوه حدود الخريطة، والحالة والطلب المختار ما يتغيروش.
export function clampZoom(current, delta, min = 3, max = 19) {
  const next = Number(current || min) + Number(delta || 0);
  return Math.min(max, Math.max(min, next));
}


// تحكم اللي يظهر على الخريطة: كل طبقة لوحدها، والاختيار يتحفظ ويرجع زي ما هو.
export const MAP_LAYER_KEYS = ['landmarks', 'gates', 'zones', 'captains', 'orders'];
export const DEFAULT_MAP_LAYERS = Object.freeze({
  landmarks: true, gates: true, zones: true, captains: true, orders: true,
});

export function normalizeMapLayers(value) {
  let parsed = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { parsed = null; }
  }
  const source = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  return Object.fromEntries(MAP_LAYER_KEYS.map((key) => [
    key,
    typeof source[key] === 'boolean' ? source[key] : DEFAULT_MAP_LAYERS[key],
  ]));
}

export function toggleMapLayer(layers, key) {
  const current = normalizeMapLayers(layers);
  if (!MAP_LAYER_KEYS.includes(key)) return current;
  return { ...current, [key]: !current[key] };
}
