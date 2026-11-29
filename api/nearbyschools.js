'use strict';

const {
  parseLatLon, clampInt, haversine,
  setCache, sameOriginOnly, noStore, rateLimit,
  fetchWithTimeout, nominatimTry,
} = require('./_lib');

const KAKAO_KEY = process.env.KAKAO_REST_API_KEY;

const TYPE_KEYWORDS = {
  '초등학교': '초등',
  '중학교': '중학',
  '고등학교': '고등',
  '유치원': '유치',
  '특수학교': '특수',
};

// "대구관천초등학교" → "관천초" 같은 축약명도 같은 유형으로 인정한다.
function matchesType(name, keyword) {
  if (!keyword) return true;
  if (name.includes(keyword)) return true;
  if (keyword === '초등') return /초$/.test(name);
  if (keyword === '중학') return /중$/.test(name);
  if (keyword === '고등') return /고$/.test(name);
  if (keyword === '유치') return /유$/.test(name);
  return false;
}

module.exports = async (req, res) => {
  sameOriginOnly(res);
  if (!rateLimit(req, res, { limit: 60 })) return;

  const at = parseLatLon(req.query.lat, req.query.lon);
  if (!at) {
    noStore(res);
    return res.status(400).json({ error: 'lat, lon 값이 올바르지 않습니다.', schools: [], failed: true });
  }

  const r = clampInt(req.query.radius, 3000, 500, 5000);
  const schoolType = String(req.query.schoolType || '').slice(0, 20);
  const isKindergarten = schoolType.includes('유치');
  const keyword = Object.entries(TYPE_KEYWORDS).find(([k]) => schoolType.includes(k))?.[1] ?? null;

  const found = [];
  const seen = new Set();
  const sources = [];

  function add(name, lat, lon) {
    const clean = String(name || '').trim();
    if (!clean || seen.has(clean)) return;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (!matchesType(clean, keyword)) return;
    const distance = haversine(at.lat, at.lon, lat, lon);
    if (distance > r) return;
    seen.add(clean);
    found.push({ name: clean, lat, lon, distance });
  }

  // ── 1순위: 카카오 SC4(학교) 카테고리 검색 ─────────────
  if (KAKAO_KEY) {
    try {
      for (const page of ['1', '2']) {
        const kakaoRes = await fetchWithTimeout(
          'https://dapi.kakao.com/v2/local/search/category.json?' +
          new URLSearchParams({
            category_group_code: 'SC4',
            x: String(at.lon),
            y: String(at.lat),
            radius: String(r),
            size: '15',
            page,
            sort: 'distance',
          }),
          { timeout: 4000, headers: { Authorization: 'KakaoAK ' + KAKAO_KEY } },
        );
        if (!kakaoRes.ok) break;
        const data = await kakaoRes.json();
        (data.documents || []).forEach((doc) => {
          add(doc.place_name, parseFloat(doc.y), parseFloat(doc.x));
        });
        if (data.meta?.is_end) break;
      }
      if (found.length) sources.push('kakao');
    } catch (_) {}
  }

  // ── 2순위: Nominatim amenity 검색 ────────────────────
  // (Overpass는 응답 지연·차단이 잦아 쓰지 않는다.)
  let lookupOk = sources.length > 0;

  if (!found.length) {
    const dlat = r / 111000;
    const dlon = r / (111000 * Math.cos((at.lat * Math.PI) / 180));
    const { ok, items } = await nominatimTry({
      amenity: isKindergarten ? 'kindergarten' : 'school',
      format: 'json',
      limit: '50',
      countrycodes: 'kr',
      viewbox: `${at.lon - dlon},${at.lat + dlat},${at.lon + dlon},${at.lat - dlat}`,
      bounded: '1',
      'accept-language': 'ko',
    }, { timeout: 5000 });

    lookupOk = lookupOk || ok;

    items.forEach((item) => {
      const name = String(item.display_name || '').split(',')[0];
      add(name, parseFloat(item.lat), parseFloat(item.lon));
    });
    if (ok && found.length) sources.push('nominatim');
  }

  const schools = found.sort((a, b) => a.distance - b.distance).slice(0, 40);

  const failed = !lookupOk;
  if (failed) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30');
  } else {
    setCache(res, 604800);
  }

  res.status(200).json({ schools, source: sources.join('+') || null, failed });
};
