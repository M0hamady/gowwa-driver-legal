// منطق لوحة تحكم التوصيل — دوال نقية قابلة للاختبار.
// البيانات الحقيقية من باك إند جوّه:
// - كباتن التوصيل المعتمدين وحالتهم: external-orders/drivers
// - اللوكيشن الحي للمتاحين: dispatch/live
// - الطلبات المستنية: delivery-requests
// التابع/الحر والتعيين المباشر ورقم الكابتن مش في أي نقطة حالية،
// فبيفضلوا «لسه ما اتسجلتش» لحد ما الباك إند يضيفهم، من غير اختراع.

export const NOT_RECORDED = 'لسه ما اتسجلتش';

export function mergeCaptains(drivers = [], liveCouriers = []) {
  const liveById = new Map(liveCouriers.map((c) => [String(c.id), c]));
  return drivers.map((d) => {
    const live = liveById.get(String(d.id)) || null;
    const lat = live && live.lat != null ? Number(live.lat) : null;
    const lng = live && live.lng != null ? Number(live.lng) : null;
    const hasLocation = Number.isFinite(lat) && Number.isFinite(lng);
    const locationOpen = Boolean(live && live.live && hasLocation);
    const busy = Boolean(d.busy || d.is_busy || (d.active_task_count || 0) > 0);
    const available = Boolean(d.available || d.is_available);
    let status = 'offline';
    if (busy) status = 'busy';
    else if (available && locationOpen) status = 'available';
    else if (available) status = 'no_location';
    return {
      id: d.id,
      name: d.full_name || d.name || d.first_name || 'كابتن جوّه',
      // التابع/الحر مش مسجل في أي نقطة حالية.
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
  available: '#1a9e54',
  busy: '#2563eb',
  no_location: '#d97706',
  offline: '#9ca3af',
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
    const lat = r.pickup_lat != null ? Number(r.pickup_lat) : null;
    const lng = r.pickup_lng != null ? Number(r.pickup_lng) : null;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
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
