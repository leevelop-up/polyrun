import type { Category } from '../context/TripContext';
import type { PlacePick } from './destinations';
// 영어 이름 -> 한국어 이름 (가이드 장소 id 기준). 없으면 원래 이름을 그대로 쓴다.
import koNames from './guide-ko.json';

// 여행 가이드 조사 데이터: src/data/guide/ 에 조사한 JSON 파일을 그대로 넣으면 바로 추천 장소로 나온다.
// 파일 형식: { region_code, region_name, places: [{ id, name_ko, type, latitude, longitude }] }
// - 어느 목적지에 넣을지는 장소들의 위치로 정한다 (cities.json 의 search 범위 안인 목적지).
//   범위 밖 지역이면 파일에 "destination": "<목적지 id>" 를 적어 준다.
// - region_name 이 지역 칩 이름이 된다.
type GuideFile = {
  region_code: string;
  region_name: string;
  destination?: string;
  places: { id: string; name_ko: string; type: string; latitude: number; longitude: number }[];
};
const FILES = import.meta.glob<GuideFile>('./guide/*.json', { eager: true, import: 'default' });
const KO = koNames as Record<string, string>;

const CAT: Record<string, Category> = { 관광지: '관광', 액티비티: '관광', 음식점: '식당', 카페: '식당', 쇼핑: '쇼핑', 호텔: '숙박', 교통: '교통' };

// 이름이 달라 자동으로는 못 잡는 중복 (가이드 id -> 이미 있는 추천 장소 이름)
const SAME: Record<string, string> = {
  'la-002': '할리우드 명예의 거리',
  'la-005': '게티 센터',
  'la-006': 'LA 카운티 미술관 (LACMA)',
  'las-vegas-004': '웰컴 투 라스베가스 사인',
  'las-vegas-006': '네온 뮤지엄',
  'las-vegas-087': '베네시안',
  'santa-monica-malibu-009': '베니스 비치'
};

const distM = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const dLat = (a.lat - b.lat) * 111320;
  const dLng = (a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
};
// 띄어쓰기·기호와 흔한 표기 흔들림(어드밴츄어/어드벤처, 라스베이거스/라스베가스)을 무시한 이름
const key = (s: string) =>
  s.replace(/[\s.'·&()-]/g, '').toLowerCase().replace(/밴/g, '벤').replace(/츄/g, '처').replace(/베이거스/g, '베가스').replace(/베니션/g, '베네시안');
// 두 이름이 얼마나 비슷한지 (글자 두 개씩 묶어 겹치는 비율, 0~1)
const bigrams = (s: string) => new Set(Array.from({ length: Math.max(s.length - 1, 1) }, (_, i) => s.slice(i, i + 2)));
const similar = (a: string, b: string) => {
  const A = bigrams(a);
  const B = bigrams(b);
  return (2 * [...A].filter((x) => B.has(x)).length) / (A.size + B.size);
};
// 같은 곳: 이름(별칭 포함)이 같거나, 150m 안의 같은 분류 장소인데 한국어 이름이 비슷하다 (하이 롤러 = 하이 롤러 관람차).
// 한 이름이 다른 이름을 품어도 길이 차이가 크면 다른 곳 (부숑 베네시안 ≠ 베네시안)
const isSame = (o: PlacePick, p: PlacePick) => {
  const theirs = [o.name, ...(o.aliases || [])].map(key);
  if ([p.name, ...(p.aliases || [])].some((n) => theirs.includes(key(n)))) return true;
  if (o.cat !== p.cat || distM(o, p) > 150) return false;
  const a = key(o.name);
  const b = key(p.name);
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return (long.includes(short) && short.length * 2 >= long.length) || similar(a, b) >= 0.6;
};

type City = { id: string; search: number[][] };

// 목적지별 가이드 장소. curated(직접 고른 추천)와 같은 곳은 뺀다.
export const buildGuide = (cities: City[], curatedOf: (id: string) => PlacePick[]): Record<string, { areas: string[]; picks: PlacePick[] }> => {
  const out: Record<string, { areas: string[]; picks: PlacePick[] }> = {};
  const inCity = (c: City, lat: number, lng: number) => c.search.some(([la, ln, km]) => distM({ lat, lng }, { lat: la, lng: ln }) <= km * 1000);

  for (const path of Object.keys(FILES).sort()) {
    const file = FILES[path];
    if (!file?.places?.length) continue;
    // 목적지: 파일에 적힌 것, 없으면 장소가 가장 많이 들어가는 목적지
    let destId = file.destination;
    if (!destId) {
      let best = 0;
      for (const c of cities) {
        const n = file.places.filter((p) => inCity(c, p.latitude, p.longitude)).length;
        if (n > best) {
          best = n;
          destId = c.id;
        }
      }
    }
    if (!destId) {
      console.warn(`[guide] ${path}: 어느 목적지인지 모름 (파일에 "destination" 을 적어 주세요)`);
      continue;
    }
    const area = file.region_name.replace(/\s*·\s*/g, '·');
    const dest = (out[destId] ||= { areas: [], picks: [] });
    if (!dest.areas.includes(area)) dest.areas.push(area);
    const curated = curatedOf(destId);

    for (const p of file.places) {
      const cat = CAT[p.type];
      if (!cat || !Number.isFinite(p.latitude) || !Number.isFinite(p.longitude)) continue;
      const raw = p.name_ko.trim();
      const pick: PlacePick = { name: KO[p.id] || raw, cat, area, lat: p.latitude, lng: p.longitude };
      // 주소처럼 쓴 이름("3rd Street Promenade, Santa Monica, CA ...")은 앞부분만 별칭으로
      const alias = raw.split(',')[0].trim();
      if (alias !== pick.name) pick.aliases = [alias];
      if (curated.some((o) => SAME[p.id] === o.name || isSame(o, pick)) || dest.picks.some((o) => isSame(o, pick))) continue;
      dest.picks.push(pick);
    }
  }
  return out;
};
