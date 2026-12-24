# 지도 경계 자료 (12/19 회의)

홈 지도에 그리는 시·군·구·동 경계예요. 사람이 고치지 않고 `scripts/build-map-areas.mjs`가 만들어요.
동네 목록(`region-data.ts`)처럼 `.ts` 파일로 만들어요. 브라우저 코드 검사(`tests/config/client-bundle.test.ts`)가 `.json` 파일은 읽지 못해서예요.

| 파일 | 언제 쓰나 | 담은 곳 |
| --- | --- | --- |
| `city.ts` | 시·군 단계(가장 멀리) | 전국 시·군·구. 멀리서 보므로 점을 많이 줄였어요 |
| `gu.ts` | 구 단계 | 전국 시·군·구 |
| `dong-ansan.ts` | 동 단계(핀이 보일 때) | 안산시 상록구·단원구의 행정동 |

어느 확대 정도가 어느 단계인지는 `map-config.ts`의 `mapStage`, 파일 모양은 `area-borders.ts`의 `AreaFile`에 있어요.

## 출처와 라이선스

> 본 데이터는 통계청 통계지리정보서비스(SGIS, https://sgis.kostat.go.kr)에서 공공누리 제1유형으로 개방한 행정동 경계를 가공한 것이며(가공: vuski/admdongkor, https://github.com/vuski/admdongkor), CC BY 4.0으로 배포됩니다.

- 원본: [ver20261001/HangJeongDong_ver20261001.geojson](https://github.com/vuski/admdongkor/tree/master/ver20261001) (2026년 10월 1일 기준)
- 우리가 바꾼 것: 읍·면·동을 시·군·구로 합치고, 점을 줄이고, 작은 섬을 빼고, 좌표를 짧은 글자로 적었어요
- 상업적으로 써도 되지만 **출처를 꼭 보여줘야 해요.** 지도 오른쪽 아래의 작은 글자(`map-config.ts`의 `AREA_SOURCE`)를 지우지 마세요

## 다시 만들기

행정구역이 바뀌거나 새 지역에서 영업을 시작할 때만 해요.

1. 위 저장소에서 최신 `HangJeongDong_ver….geojson`(약 35MB)을 **레포 밖 폴더**에 내려받아요
2. 변환 도구를 **레포 밖 빈 폴더**에 받아요. 한 번만 쓰는 도구라 `package.json`에는 넣지 않아요

```bash
npm install topojson-server@3.0.1 topojson-client@3.1.0 topojson-simplify@3.0.3
```

3. 새 지역이면 `scripts/build-map-areas.mjs`의 `FILES`에 그 시의 동 파일을 한 칸 더하고, `area-files.ts`의 `AREA_SOURCES.dong`에도 더해요
4. 레포 폴더에서 차례로 실행해요

```bash
node scripts/build-map-areas.mjs <내려받은 파일> <변환 도구를 받은 폴더>
npm run format
npx vitest run src/features/map
```

5. 시·군·구 코드가 동네 목록과 다르면 테스트가 실패해요. 그때는 `node scripts/build-regions.mjs`로 동네 목록도 새로 만들어요

## 알아 둘 점

- 바닷가는 칠할 때와 매물이 있는 구·시·군의 둘레를 닫을 때만 써요. 나머지 지역은 바닷가를 선으로 그리지 않아요
- 원본에서 이웃한 두 지역이 살짝 벌어진 곳이 전국에 몇 군데 있어요(모두 합쳐 약 1.5km, 가장 긴 곳 약 350m). 그 자리는 선이 짧게 끊겨요
