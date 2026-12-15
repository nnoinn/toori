# AI 읽기 견본 시험

진짜 AI를 붙인 읽기(S-109 메뉴판 사진, A-115 사업자등록증)가 제대로 읽는지 직접 만든 견본으로 시험한다(12/13 nnoinn, #851). 지금(3-B)과 출시 전에 같은 견본으로 다시 돌린다. 진짜 AI를 불러 돈이 들기 때문에 `npm test`·GitHub 검사에서는 돌지 않는다.

## 폴더

- `menu_photo/`: 메뉴판 사진 견본(정민석). `make-samples.mjs`가 사진과 정답을 같이 만든다
- `business_doc/`: 사업자등록증 견본(강규민, 나중에 더함)

견본 하나는 파일(사진·PDF)과 같은 이름의 정답 파일(`.json`)이다.

```json
{ "about": "두 단 메뉴판, 소요 시간 없음", "files": ["02-hair-two-columns.jpg"], "expect": {} }
```

`expect`만 목적마다 다르다. 메뉴판은 `menu-photo-sample-score.ts`의 `MenuSampleExpect`를 따른다. 모두 지어낸 이름·가격·번호로 만들고 '견본' 표시를 넣는다. 남의 사진·진짜 서류는 올리지 않는다(레포 공개).

## 돌리기

`.env.local`에 `ANTHROPIC_API_KEY`가 있어야 한다. 팀 규칙대로 가장 싼 모델(Haiku)로 몇 장부터 돌리고, 결과와 사용량을 본 뒤 늘린다.

```bash
npm run ai-samples -- menu-photo
```

- 기본은 앞의 3장만 돈다. 모두: `AI_SAMPLE_COUNT=all`, 장수: `AI_SAMPLE_COUNT=10`
- 고른 견본만: `AI_SAMPLE_ONLY=05,10` (id 앞 번호)
- 모델 바꾸기: `AI_MODEL_OVERRIDE=sonnet` (Haiku가 틀린 견본만 Sonnet으로, 기술 가이드 2장)
- 결과표를 파일로도: `AI_SAMPLE_REPORT=/경로/결과.md`

결과표에는 견본마다 맞은 줄·지어낸 줄·틀린 곳과, 부른 횟수·토큰 합이 나온다. 모두 돌렸을 때만 통과 기준(메뉴판: 이름·정가 98% 이상, 지어낸 줄 0개, 메뉴판이 아닌 사진은 '읽지 못함')으로 판단한다. 시험은 원장님 한도를 세지 않고 DB에 기록하지 않는다.

## 사업자등록증(A-115): `business_doc/`

견본 34장이에요. 정답은 `samples.json` 한 파일에 모았어요. 견본을 스크립트로 만들어서(가상 사업자 7명 × 양식 × 사진 효과) 사람·양식·효과와 정답을 같이 두었고, 실행기가 견본마다 공통 모양으로 바꿔 넘겨요. 등록증 `expect`는 등록증인지, 일곱 칸의 값(읽을 수 없는 칸은 null), 원장님이 적은 값, 받아 주는 걸린 이유 묶음(대안 포함)이에요. 정상 10장, 걸려야 하는 것 8장, 비슷한 다른 서류 4장, 사진 상태 12장(흐림·잘림·돌림·비스듬함·빛 반사·화면 사진·숫자 고침·작음·어두움)이에요.

```bash
# 돈이 들지 않는 가짜 실행(정답을 그대로 돌려준다). 실행기와 규칙 차이를 먼저 볼 때
AI_SAMPLE_COUNT=all AI_SAMPLE_MODEL=dry npx vitest run --config tests/ai-samples/vitest.config.mts business_doc

# Haiku로 5장(.env.local의 ANTHROPIC_API_KEY를 쓴다)
AI_SAMPLE_IDS=n01,n04,m01,o02,q06 npx vitest run --config tests/ai-samples/vitest.config.mts business_doc

# Haiku로 모두, 결과 표를 파일로
AI_SAMPLE_COUNT=all AI_SAMPLE_OUT=결과.md npx vitest run --config tests/ai-samples/vitest.config.mts business_doc

# Haiku가 틀린 장만 Sonnet으로
AI_SAMPLE_IDS=q02,q03 AI_SAMPLE_MODEL=sonnet npx vitest run --config tests/ai-samples/vitest.config.mts business_doc
```

| 값 | 뜻 |
| --- | --- |
| `AI_SAMPLE_COUNT` | 앞에서부터 몇 장을 부를지(숫자, 또는 `all`). `AI_SAMPLE_IDS`가 없으면 꼭 적어야 해요 |
| `AI_SAMPLE_IDS` | 고를 견본 id(쉼표로 이어서) |
| `AI_SAMPLE_MODEL` | `haiku`(기본), `sonnet`, `dry`(AI를 부르지 않는 가짜) |
| `AI_SAMPLE_OUT` | 결과 표(마크다운)를 적을 파일 |

결과 표에서 보는 것:

- **칸 정확도**: 등록증으로 읽은 장에서 일곱 칸(등록번호·상호·대표자·개업일·주소·업태·종목)이 정답과 맞은 비율. 사진에서 읽을 수 없는 칸에 값을 적었으면 '지어낸 칸'으로 따로 세요.
- **걸린 이유**: 장마다 걸린 이유가 정답과 같은지. 사람이 봐도 애매한 장은 정답을 둘까지 받아요. 🟡 기준 90% 이상
- **잘못 자동 승인**: 걸려야 하는데 걸린 이유가 하나도 없는 장. 🟡 기준 0건
- **규칙 차이**: AI가 정답대로 읽어도 지금 비교 규칙(`compareBusinessDoc`)이 정답과 다르게 거는 장. AI 잘못이 아니라서 걸린 이유 비율에서 빼고 따로 보여 줘요

견본을 고치거나 더하려면 `samples.json`을 고친 뒤 그 장만 다시 만들어요(글꼴에 따라 다른 장이 조금 달라질 수 있어서). 이 컴퓨터에 깔린 크롬을 써요.

```bash
node tests/ai-samples/business_doc/make-samples.mjs q07 q11
```
