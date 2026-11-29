'use strict';

// api/ 안에서 밑줄(_)로 시작하는 파일은 Vercel이 라우트로 노출하지 않는 공용 모듈이다.

const UA = 'SchoolMap/1.0 (+https://school-map-green.vercel.app)';

// 대한민국 영역 밖 좌표는 거부 — 외부 무료 API를 임의 좌표로 긁는 것을 막는다.
const KR = { latMin: 32.5, latMax: 39.0, lonMin: 124.0, lonMax: 132.5 };

const EDU_CODES = new Set([
  'B10', 'C10', 'D10', 'E10', 'F10', 'G10', 'H10', 'I10', 'J10',
  'K10', 'M10', 'N10', 'P10', 'Q10', 'R10', 'S10', 'T10',
]);

function parseLatLon(latRaw, lonRaw) {
  const lat = parseFloat(latRaw);
  const lon = parseFloat(lonRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < KR.latMin || lat > KR.latMax) return null;
  if (lon < KR.lonMin || lon > KR.lonMax) return null;
  return { lat, lon };
}

function clampInt(raw, def, min, max) {
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(n, min), max);
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const f1 = (lat1 * Math.PI) / 180, f2 = (lat2 * Math.PI) / 180;
  const df = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(df / 2) ** 2 + Math.cos(f1) * Math.cos(f2) * Math.sin(dl / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

// 같은 질의가 반복되면 Vercel CDN이 받아내므로 NEIS·OSM 호출량이 크게 줄어든다.
function setCache(res, seconds) {
  res.setHeader(
    'Cache-Control',
    `public, max-age=60, s-maxage=${seconds}, stale-while-revalidate=604800`,
  );
}

function noStore(res) {
  res.setHeader('Cache-Control', 'no-store');
}

// 이 앱의 화면에서만 쓰는 API이므로 다른 사이트가 백엔드로 끌어 쓰지 못하게 한다.
// (와일드카드 CORS 헤더를 주지 않는다 = 브라우저가 외부 출처 요청을 차단)
function sameOriginOnly(res) {
  res.setHeader('Vary', 'Origin');
}

// 서버리스라 인스턴스별 집계지만, 단순 반복 호출(스크립트 긁기)은 충분히 걸러낸다.
const HITS = new Map();

function rateLimit(req, res, { limit = 60, windowMs = 60000 } = {}) {
  const fwd = String(req.headers['x-forwarded-for'] || '');
  const ip = fwd.split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();

  if (HITS.size > 5000) HITS.clear();

  const hits = (HITS.get(ip) || []).filter((t) => now - t < windowMs);
  hits.push(now);
  HITS.set(ip, hits);

  if (hits.length > limit) {
    res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
    noStore(res);
    res.status(429).json({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
    return false;
  }
  return true;
}

async function fetchWithTimeout(url, { timeout = 5000, ...opts } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function nominatimTry(params, { timeout = 5000 } = {}) {
  try {
    const r = await fetchWithTimeout(
      'https://nominatim.openstreetmap.org/search?' + new URLSearchParams(params),
      { timeout, headers: { 'User-Agent': UA, 'Accept-Language': 'ko' } },
    );
    if (!r.ok) return { ok: false, items: [] };
    const data = await r.json();
    return { ok: true, items: Array.isArray(data) ? data : [] };
  } catch (_) {
    return { ok: false, items: [] };
  }
}

// 호출 실패와 "결과 없음"을 구분해야 하는 곳은 nominatimTry 를 쓴다.
async function nominatim(params, opts) {
  return (await nominatimTry(params, opts)).items;
}

module.exports = {
  UA, EDU_CODES,
  parseLatLon, clampInt, haversine,
  setCache, noStore, sameOriginOnly, rateLimit,
  fetchWithTimeout, nominatim, nominatimTry,
};
