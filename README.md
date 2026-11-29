# School Map

학교명을 검색해 위치·연락처·학급 편성과 인근 학교·역을 지도에서 보여주는 웹앱.
NEIS 교육정보 개방 포털 + OpenStreetMap 기반, Vercel에 배포한다.

## 배포 전 필수 설정

Vercel 프로젝트 → Settings → Environment Variables 에 아래를 넣어야 동작한다.
(인증키는 소스에 넣지 않는다 — 저장소가 공개라 그대로 노출된다.)

| 변수 | 필수 | 용도 |
| --- | --- | --- |
| `NEIS_API_KEY` | **필수** | 학교 기본정보·학급 정보 조회. 없으면 검색이 500으로 실패한다. |
| `KAKAO_REST_API_KEY` | 권장 | 학교 좌표·인근 학교·역 조회. 카카오 개발자센터의 **REST API 키**여야 한다(JavaScript 키를 넣으면 401 `KA Header is required`). 없으면 OpenStreetMap으로 폴백한다. |
| `JUSO_CONFM_KEY` | 선택 | 행정안전부 도로명주소 좌표 보정. |
| `NAVER_CLIENT_ID` / `NAVER_CLIENT_SECRET` | 선택 | 네이버 지오코딩 폴백. |

변수명·발급처는 `.env.example` 참고. 로컬에서는 같은 값을 `.env`에 둔다(`.gitignore` 대상).

## 외부 서비스 사용 원칙

- 지오코딩·인근 학교·역 조회는 **반드시 서버(`/api/*`)를 거친다.** 브라우저에서
  Nominatim을 직접 호출하면 OSM 이용정책(초당 1건·대량 사용 금지)에 어긋나고
  접속자가 늘면 차단된다.
- 모든 조회 응답에 `s-maxage` 캐시 헤더를 달아 같은 학교를 다시 눌러도 Vercel CDN이
  대신 응답한다. 외부 호출량이 학교당 사실상 1회로 줄어든다.
- 조회 실패 응답은 캐시하지 않는다(`s-maxage=30`). 일시적 장애가 굳지 않게 한다.
- 각 엔드포인트는 파라미터를 검증하고(좌표는 국내 범위, 학교명 2자 이상) IP당
  분당 60회로 제한한다. 다른 사이트가 이 API를 백엔드로 끌어 쓰지 못하게
  와일드카드 CORS 헤더도 주지 않는다.

## 로컬 실행

```bash
npm install
npx vercel dev          # 또는 임의의 정적 서버 + 함수 런타임
npx jest                # NEIS_API_KEY 가 있으면 실제 조회까지 검증
```

## 데이터 출처

- 학교 정보: 교육부 나이스 교육정보 개방 포털 (https://open.neis.go.kr)
- 지도·장소: © OpenStreetMap contributors (https://www.openstreetmap.org/copyright)

## 메모

- `netlify/` 와 `netlify.toml` 은 Netlify 시절 레거시다. 현재 배포는 `api/` 를 쓰므로
  Netlify로 돌아갈 일이 없으면 지워도 된다.
- `standalone.html` 은 서버 없이 쓰는 단독 파일이라 쓰는 사람이 자기 NEIS 키를
  한 번 입력하게 되어 있다. 키를 적어 넣은 상태로 남에게 주지 말 것.
