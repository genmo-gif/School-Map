'use strict';

const {
  EDU_CODES, setCache, noStore, sameOriginOnly, rateLimit, fetchWithTimeout,
} = require('./_lib');

// 인증키는 환경변수에서만 읽는다 (소스에 넣으면 공개 저장소에 그대로 노출된다).
const NEIS_KEY = process.env.NEIS_API_KEY;
const NEIS_BASE = 'https://open.neis.go.kr/hub';

module.exports = async (req, res) => {
  sameOriginOnly(res);
  if (!rateLimit(req, res, { limit: 60 })) return;

  if (!NEIS_KEY) {
    noStore(res);
    return res.status(500).json({
      error: '서버에 NEIS_API_KEY 환경변수가 설정되지 않았습니다.',
      schools: [],
    });
  }

  const name = String(req.query.name || '').trim();
  const edu = String(req.query.edu || '').trim();

  // 학교명 없이 호출하면 전국 목록이 그대로 나가 인증키 일일 한도를 태운다.
  if (name.length < 2) {
    noStore(res);
    return res.status(400).json({ error: '학교명을 2자 이상 입력해 주세요.', schools: [] });
  }
  if (name.length > 30) {
    noStore(res);
    return res.status(400).json({ error: '학교명이 너무 깁니다.', schools: [] });
  }
  if (edu && !EDU_CODES.has(edu)) {
    noStore(res);
    return res.status(400).json({ error: '시도교육청 코드가 올바르지 않습니다.', schools: [] });
  }

  const params = new URLSearchParams({
    KEY: NEIS_KEY,
    Type: 'json',
    pIndex: '1',
    pSize: '100',
    SCHUL_NM: name,
  });
  if (edu) params.set('ATPT_OFCDC_SC_CODE', edu);

  try {
    const r = await fetchWithTimeout(`${NEIS_BASE}/schoolInfo?${params}`, { timeout: 8000 });
    const data = await r.json();

    const rows = data.schoolInfo?.[1]?.row;
    const schools = rows ? (Array.isArray(rows) ? rows : [rows]) : [];

    // 학교 기본정보는 거의 바뀌지 않으므로 하루 동안 CDN이 대신 응답한다.
    setCache(res, 86400);
    res.status(200).json({ schools });
  } catch (err) {
    noStore(res);
    res.status(502).json({ error: '학교 정보 조회에 실패했습니다.', schools: [] });
  }
};
