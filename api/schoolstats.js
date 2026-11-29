'use strict';

const {
  EDU_CODES, setCache, noStore, sameOriginOnly, rateLimit, fetchWithTimeout,
} = require('./_lib');

const NEIS_KEY = process.env.NEIS_API_KEY;
const NEIS_BASE = 'https://open.neis.go.kr/hub';

const AVG_CLASS_SIZE = {
  '초등학교': 21,
  '중학교': 26,
  '고등학교': 25,
  '특수학교': 6,
};

module.exports = async (req, res) => {
  sameOriginOnly(res);
  if (!rateLimit(req, res, { limit: 60 })) return;

  if (!NEIS_KEY) {
    noStore(res);
    return res.status(500).json({ error: '서버에 NEIS_API_KEY 환경변수가 설정되지 않았습니다.' });
  }

  const edu = String(req.query.edu || '').trim();
  const code = String(req.query.code || '').trim();
  const schoolType = String(req.query.schoolType || '').slice(0, 20);

  if (!EDU_CODES.has(edu) || !/^\d{7}$/.test(code)) {
    noStore(res);
    return res.status(400).json({ error: 'edu, code 값이 올바르지 않습니다.' });
  }

  const thisYear = new Date().getFullYear().toString();
  const prevYear = (new Date().getFullYear() - 1).toString();

  async function fetchClassInfo(ay) {
    const params = new URLSearchParams({
      KEY: NEIS_KEY,
      Type: 'json',
      pIndex: '1',
      pSize: '1000',
      ATPT_OFCDC_SC_CODE: edu,
      SD_SCHUL_CODE: code,
      AY: ay,
    });
    const r = await fetchWithTimeout(`${NEIS_BASE}/classInfo?${params}`, { timeout: 8000 });
    const data = await r.json();
    if (data.RESULT) return null;
    return data.classInfo?.[1]?.row ?? null;
  }

  let rows = null;
  let usedYear = null;

  try {
    rows = await fetchClassInfo(thisYear);
    if (rows && rows.length > 0) {
      usedYear = thisYear;
    } else {
      rows = await fetchClassInfo(prevYear);
      if (rows && rows.length > 0) usedYear = prevYear;
    }
  } catch (_) {
    noStore(res);
    return res.status(502).json({ error: '학급 정보 조회에 실패했습니다.' });
  }

  if (!rows || rows.length === 0) {
    setCache(res, 3600);
    return res.status(200).json({ classes: null, students: null, year: null });
  }

  const totalClasses = rows.length;

  const typeKey = Object.keys(AVG_CLASS_SIZE).find((k) =>
    schoolType.includes(k.replace('학교', '')),
  );
  const avgSize = AVG_CLASS_SIZE[typeKey] ?? AVG_CLASS_SIZE['중학교'];
  const estimatedStudents = totalClasses * avgSize;

  const gradeMap = {};
  for (const row of rows) {
    gradeMap[row.GRADE] = (gradeMap[row.GRADE] || 0) + 1;
  }
  const gradeBreakdown = Object.entries(gradeMap)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([g, n]) => `${g}학년 ${n}반`)
    .join(', ');

  // 학급 편성은 학년도 단위로만 바뀐다.
  setCache(res, 86400);
  res.status(200).json({
    classes: totalClasses,
    gradeBreakdown,
    students: estimatedStudents,
    year: usedYear,
  });
};
