'use strict';

const {
  parseLatLon, clampInt, haversine,
  setCache, noStore, sameOriginOnly, rateLimit,
  fetchWithTimeout, nominatimTry,
} = require('./_lib');

const KAKAO_KEY = process.env.KAKAO_REST_API_KEY;

// OSM 태그로 도시철도(지하철·경전철·모노레일)와 일반철도를 가른다.
function isUrbanRail(extratags = {}) {
  return ['subway', 'light_rail', 'monorail'].includes(extratags.station)
    || extratags.subway === 'yes'
    || extratags.light_rail === 'yes'
    || extratags.monorail === 'yes';
}

module.exports = async (req, res) => {
  sameOriginOnly(res);
  if (!rateLimit(req, res, { limit: 60 })) return;

  const at = parseLatLon(req.query.lat, req.query.lon);
  if (!at) {
    noStore(res);
    return res.status(400).json({ error: 'lat, lon 값이 올바르지 않습니다.', stations: [], failed: true });
  }
  const r = clampInt(req.query.radius, 3000, 500, 5000);

  const subway = [];
  const railway = [];
  const seen = new Set();
  let source = null;

  function add(list, rawName, lat, lon, type) {
    let name = String(rawName || '').trim();
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    // OSM은 역 이름을 "태전"처럼 접미사 없이 담고 있는 경우가 많다.
    if (!/역$/.test(name)) name += '역';
    if (seen.has(name)) return;
    const distance = haversine(at.lat, at.lon, lat, lon);
    if (distance > r) return;
    seen.add(name);
    list.push({ name, lat, lon, type, distance });
  }

  // ── 1순위: 카카오 SW8(지하철역) — REST 키가 설정돼 있으면 가장 빠르고 정확하다
  if (KAKAO_KEY) {
    try {
      const kakaoRes = await fetchWithTimeout(
        'https://dapi.kakao.com/v2/local/search/category.json?' +
        new URLSearchParams({
          category_group_code: 'SW8',
          x: String(at.lon),
          y: String(at.lat),
          radius: String(r),
          size: '15',
          sort: 'distance',
        }),
        { timeout: 3500, headers: { Authorization: 'KakaoAK ' + KAKAO_KEY } },
      );
      if (kakaoRes.ok) {
        const kakaoData = await kakaoRes.json();
        (kakaoData.documents || []).forEach((doc) => {
          add(subway, doc.place_name, parseFloat(doc.y), parseFloat(doc.x), 'subway');
        });
        if (subway.length) source = 'kakao';
      }
    } catch (_) {}
  }

  // ── 2순위: Nominatim 'railway station' 질의
  // (Overpass는 응답이 수십 초씩 걸리거나 아예 막히는 일이 많아 쓰지 않는다.
  //  이 질의는 extratags로 노선 종류까지 알려주고 0.5초 안에 돌아온다.)
  let lookupOk = source !== null;

  if (!subway.length && !railway.length) {
    const dlat = r / 111000;
    const dlon = r / (111000 * Math.cos((at.lat * Math.PI) / 180));
    const { ok, items } = await nominatimTry({
      q: 'railway station',
      format: 'json',
      limit: '40',
      countrycodes: 'kr',
      viewbox: `${at.lon - dlon},${at.lat + dlat},${at.lon + dlon},${at.lat - dlat}`,
      bounded: '1',
      extratags: '1',
      namedetails: '1',
    }, { timeout: 5000 });

    lookupOk = lookupOk || ok;

    items.forEach((item) => {
      if (item.class !== 'railway') return;
      if (!['station', 'halt'].includes(item.type)) return;
      const name = item.namedetails?.['name:ko'] || item.name
        || String(item.display_name || '').split(',')[0];
      const urban = isUrbanRail(item.extratags || {});
      add(urban ? subway : railway, name, parseFloat(item.lat), parseFloat(item.lon),
        urban ? 'subway' : 'railway');
    });

    if (ok && (subway.length || railway.length)) source = 'nominatim';
  }

  const stations = [...subway, ...railway]
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 10);

  // 조회 실패와 "역이 없음"을 구분해 화면에서 다르게 안내한다.
  // 실패한 응답은 CDN이 오래 들고 있으면 안 되므로 캐시도 가른다.
  const failed = !lookupOk;
  if (failed) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30');
  } else {
    setCache(res, 604800);
  }

  res.status(200).json({ stations, source, failed });
};
