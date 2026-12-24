// 홈 지도의 시·군·구·동 경계 자료 만들기 (12/19 회의). 한 번 돌려 src/features/map/areas/*.ts를 만들고, 행정구역이 바뀌면 다시 돌린다.
// 자료는 동네 목록(region-data.ts)처럼 .ts로 만든다. 브라우저 코드 검사(tests/config/client-bundle.test.ts)가 .json 파일은 읽지 못한다.
// 자료를 받는 곳, 돌리는 순서, 출처 표시 의무는 src/features/map/areas/README.md에 있다.
//   node scripts/build-map-areas.mjs <내려받은 HangJeongDong_ver….geojson> <변환 도구를 받은 폴더>
// 1) 전국 읍·면·동을 시·군·구로 합치고, 이웃끼리 맞닿은 선을 한 번만 남긴다(따로 두면 점선이 겹쳐 실선처럼 보인다)
// 2) 화면에서 티가 나지 않을 만큼 점을 줄이고, 작은 섬을 뺀다
// 3) 좌표를 앞 점과의 차이로 적어 글자로 줄인다(구글 폴리라인 방식, area-borders.ts의 decodeLine이 푼다)

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';

const [input, toolDir] = process.argv.slice(2);
if (!input || !toolDir) {
  throw new Error('내려받은 geojson 파일과 변환 도구를 받은 폴더를 넣어 주세요. 순서는 src/features/map/areas/README.md에 있어요.');
}
// 한 번만 쓰는 도구라 package.json에 넣지 않고, 레포 밖에 받은 것을 읽는다
const tool = createRequire(`${resolve(toolDir)}/`);
const { feature, mergeArcs } = tool('topojson-client');
const { topology } = tool('topojson-server');
const { filter, filterAttachedWeight, presimplify, simplify, sphericalRingArea, sphericalTriangleArea } = tool('topojson-simplify');

const OUT_DIR = 'src/features/map/areas';
// 원본 판(예: ver20261001). 출처 글에 적는다
const VERSION = basename(input).match(/ver\d{8}/)?.[0] ?? basename(input);
const EARTH_RADIUS_M = 6371000;

/** 이웃끼리 거의 같은 좌표를 같은 점으로 맞추는 눈금(전체 폭을 이만큼으로 나눈다. 100만이면 약 0.7m) */
const SNAP = 1e6;

// 시·군·구 코드(법정동 코드 앞 5자리). 우리 동네 목록(region-data.ts)·샵의 sigungu_code와 같다
const sigunguCode = (properties) => properties.sgg;

// minTriangleM2: 이 넓이보다 작게 튀어나온 점을 뺀다. 그 파일을 가장 가까이서 볼 때 화면의 5×5점 넓이로 정했다
// minIslandM2: 이보다 작은 섬(따로 떨어진 둘레)을 뺀다
const FILES = [
  {
    name: 'city', // 시·군 단계. 가장 가까울 때 한 점이 64m
    title: '시·군 단계, 전국(멀리서 보므로 점을 많이 줄였다)',
    codeOf: sigunguCode,
    pick: () => true,
    minTriangleM2: 100_000,
    minIslandM2: 1_000_000,
    scale: 10_000, // 소수 넷째 자리 ≈ 10m
  },
  {
    name: 'gu', // 구 단계. 한 점이 16m
    title: '구 단계, 전국',
    codeOf: sigunguCode,
    pick: () => true,
    minTriangleM2: 6_000,
    minIslandM2: 200_000,
    scale: 10_000,
  },
  {
    name: 'dong-ansan', // 동 단계(안산시). 가까이서 보고 점도 적어서 원본 그대로 둔다
    title: '동 단계, 안산시 상록구·단원구',
    codeOf: (properties) => properties.adm_cd2,
    pick: (properties) => ['41271', '41273'].includes(properties.sgg),
    minTriangleM2: 0,
    minIslandM2: 0,
    scale: 100_000, // 소수 다섯째 자리 ≈ 1m
  },
];

const toSteradians = (squareMeters) => squareMeters / EARTH_RADIUS_M ** 2;

/** 같은 코드의 읍·면·동을 하나로 합친 지역 목록(GeoJSON) */
function dissolve(source, codeOf) {
  const byCode = new Map();
  for (const geometry of source.objects.dong.geometries) {
    const code = codeOf(geometry.properties);
    byCode.set(code, [...(byCode.get(code) ?? []), geometry]);
  }
  const geometries = [...byCode].map(([code, parts]) => ({
    ...mergeArcs(source, parts),
    properties: { code, picked: parts[0].properties },
  }));
  return feature(source, { type: 'GeometryCollection', geometries });
}

/** 앞 점과의 차이를 글자로. 음수도 짧게 적으려고 한 비트를 부호로 쓴다 */
function encodeLine(points) {
  let last = [0, 0];
  let text = '';
  for (const point of points) {
    for (const axis of [0, 1]) {
      const delta = point[axis] - last[axis];
      let value = delta < 0 ? ~(delta << 1) : delta << 1;
      for (; value >= 32; value >>= 5) text += String.fromCharCode((32 | (value & 31)) + 63);
      text += String.fromCharCode(value + 63);
    }
    last = point;
  }
  return text;
}

/** [경도, 위도] 선 → 눈금 번호 [위도, 경도]. 줄인 뒤 같은 점이 이어지면 하나만 남긴다 */
function toGrid(arc, scale) {
  const points = arc.map(([lng, lat]) => [Math.round(lat * scale), Math.round(lng * scale)]);
  return points.filter(([lat, lng], i) => i === 0 || i === points.length - 1 || lat !== points[i - 1][0] || lng !== points[i - 1][1]);
}

/** 만든 파일 맨 위의 설명과 출처(CC BY 4.0은 출처를 꼭 적어야 한다) */
const header = (title) => `// 홈 지도 경계 자료: ${title} (12/19 회의). scripts/build-map-areas.mjs가 만든 파일이라 손으로 고치지 않는다.
// 출처: 통계청 SGIS 행정동 경계(공공누리 제1유형)를 vuski/admdongkor가 가공한 ${VERSION}, CC BY 4.0. 자세한 것은 README.md

import type { AreaFile } from '../area-borders';

const AREA_FILE: AreaFile = `;

function build(source, { name, title, codeOf, pick, minTriangleM2, minIslandM2, scale }) {
  // 합친 뒤 다시 이어야 읍·면·동이 만나던 자리에서 끊긴 선이 하나로 합쳐진다
  let topo = topology({ areas: dissolve(source, codeOf) }, SNAP);
  topo = simplify(presimplify(topo, sphericalTriangleArea), toSteradians(minTriangleM2));
  topo = filter(topo, filterAttachedWeight(topo, toSteradians(minIslandM2), sphericalRingArea));

  const geometries = topo.objects.areas.geometries.filter((geometry) => geometry.type !== null);
  const ringsOf = ({ type, arcs }) => (type === 'Polygon' ? arcs : arcs.flat());
  // 선마다 닿은 지역 수. 둘이면 다른 지역과 맞닿은 선, 하나면 바닷가
  const touching = new Map();
  for (const geometry of geometries) {
    const used = new Set(ringsOf(geometry).flat().map((index) => (index < 0 ? ~index : index)));
    for (const index of used) touching.set(index, (touching.get(index) ?? 0) + 1);
  }

  const picked = geometries.filter(({ properties }) => pick(properties.picked));
  const used = [...new Set(picked.flatMap((g) => ringsOf(g).flat().map((index) => (index < 0 ? ~index : index))))];
  const ordered = used.toSorted((a, b) => touching.get(b) - touching.get(a) || a - b);
  const newIndex = new Map(ordered.map((index, i) => [index, i]));
  const areas = Object.fromEntries(
    picked
      .toSorted((a, b) => a.properties.code.localeCompare(b.properties.code))
      .map((geometry) => [
        geometry.properties.code,
        ringsOf(geometry).map((ring) => ring.map((index) => (index < 0 ? ~newIndex.get(~index) : newIndex.get(index)))),
      ]),
  );
  const grids = ordered.map((index) => toGrid(topo.arcs[index], scale));
  const file = {
    scale,
    borderCount: ordered.filter((index) => touching.get(index) > 1).length,
    lines: grids.map(encodeLine),
    areas,
  };
  const text = JSON.stringify(file);
  writeFileSync(`${OUT_DIR}/${name}.ts`, `${header(title)}${text};\n\nexport default AREA_FILE;\n`);
  const points = grids.reduce((sum, grid) => sum + grid.length, 0);
  // 빌드가 빈칸을 지운 뒤 브라우저가 받는 크기와 거의 같다
  const kb = Math.round(text.length / 1024);
  console.log(`${name}.ts: ${kb}KB, 지역 ${picked.length}곳, 선 ${ordered.length}개(경계 ${file.borderCount}), 점 ${points}개`);
}

const source = topology({ dong: JSON.parse(readFileSync(input, 'utf8')) }, SNAP);
for (const file of FILES) build(source, file);
