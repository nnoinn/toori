# AI 견본 품질 시험

진짜 AI(Claude API)로 직접 만든 견본을 읽혀서 정답과 맞춰 보는 시험이에요. 지금(3-B) 한 번 하고, 출시 전에 같은 견본으로 다시 해요(docs/stage3-spec.md A-115 '자동 승인 켜고 끄기와 견본 품질 시험', S-109 '견본 시험').

- **돈이 들어요.** 부를 때마다 토큰 비용이 나가요. 팀 규칙대로 가장 싼 모델(Haiku)로 3~5장부터 하고, 결과를 본 뒤 늘려요. 비싼 모델(Sonnet)은 Haiku가 틀린 장만 골라서 해요(기술 가이드 2장 'AI 비용 안전장치').
- **`npm test`와 GitHub 검사에서는 돌지 않아요.** 시험 파일 이름이 `*.sample.ts`라서 레포 뿌리의 테스트 설정은 이 파일을 읽지 않아요. 이 폴더의 `vitest.config.mts`로만 돌고, GitHub 검사·Vercel에서는 시작하자마자 멈춰요.
- **남의 진짜 서류·사진은 쓰지 않아요.** 견본은 지어낸 값으로 직접 만들고, 모든 장에 '견본' 표시를 넣어요. 레포가 공개라서 개인정보가 없는지 올리기 전에 직접 열어 봐요.
- **사업자등록번호는 검증 숫자(끝자리)가 일부러 틀린 번호를 써요.** 검증 숫자가 맞으면 실제 사업자의 번호일 수 있어서예요. 새 견본을 만들 때도 같은 규칙을 지켜요.

## 폴더 모양

목적마다 폴더 하나예요. 메뉴판 사진(S-109)도 같은 모양으로 `menu-photo/`를 만들면 돼요.

| 파일 | 내용 |
| --- | --- |
| `<목적>/samples.json` | 견본마다 파일 이름, 무리(정상·걸려야 함 등), 제목, 정답 |
| `<목적>/files/` | 견본 파일(사진·PDF). 레포에 올려 두고 출시 전에 그대로 다시 쓴다 |
| `<목적>/make-samples.mjs` | 견본을 만드는 스크립트(있으면) |
| `<목적>/run.sample.ts` | 시험 실행기. 레포의 읽기 함수를 그대로 쓰고, 한도 세기·기록만 DB 대신 메모리에 둔다 |

## 사업자등록증(A-115): `business-doc/`

견본 34장이에요. 정상 10장, 걸려야 하는 것 8장, 비슷한 다른 서류 4장, 사진 상태 12장(흐림·잘림·돌림·비스듬함·빛 반사·화면 사진·숫자 고침·작음·어두움)이에요.

```bash
# 돈이 들지 않는 가짜 실행(정답을 그대로 돌려준다). 실행기와 규칙 차이를 먼저 볼 때
AI_SAMPLE_COUNT=all AI_SAMPLE_MODEL=dry npx vitest run --config tests/ai-samples/vitest.config.mts business-doc

# Haiku로 5장(.env.local의 ANTHROPIC_API_KEY를 쓴다)
AI_SAMPLE_IDS=n01,n04,m01,o02,q06 npx vitest run --config tests/ai-samples/vitest.config.mts business-doc

# Haiku로 모두, 결과 표를 파일로
AI_SAMPLE_COUNT=all AI_SAMPLE_OUT=결과.md npx vitest run --config tests/ai-samples/vitest.config.mts business-doc

# Haiku가 틀린 장만 Sonnet으로
AI_SAMPLE_IDS=q02,q03 AI_SAMPLE_MODEL=sonnet npx vitest run --config tests/ai-samples/vitest.config.mts business-doc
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
node tests/ai-samples/business-doc/make-samples.mjs q07 q11
```
