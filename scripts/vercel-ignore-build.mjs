// Vercel "Ignored Build Step"(vercel.json의 ignoreCommand). 문서만 바뀐 배포는 빌드하지 않는다(11/17 nnoinn).
// 무료 플랜의 배포 저장 공간(10GB)이 남아 있는 배포 수만큼 차서, 앱과 상관없는 배포를 줄인다. 앱은 docs/와 마크다운을 읽지 않는다.
// 종료 코드(Vercel 규칙): 0 = 빌드하지 않음(배포는 CANCELED로 남고 운영 배포는 그대로), 1 = 빌드한다. 모르면 늘 빌드한다.
// 비교 기준은 VERCEL_GIT_PREVIOUS_SHA(그 브랜치에서 마지막으로 성공한 배포의 커밋, Ignored Build Step에만 있음)라서,
// 여러 커밋을 한 번에 푸시해도 마지막 배포 뒤 바뀐 것을 모두 본다. 브랜치의 첫 배포(비어 있음)나 Vercel이 받은 기록(깊이 10)에
// 그 커밋이 없어서 비교하지 못하면 빌드한다.
// 사람이 [Redeploy]를 누른 것은 문서만 바뀐 커밋이어도 빌드한다(12/27). 환경변수(점검 비상 스위치 등)를 바꾸고 다시 배포했는데
// 건너뛰면 바꾼 값이 적용되지 않는다.

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** 앱 빌드와 상관없는 파일인지: docs/ 아래이거나 마크다운(.md) */
export function isDocsOnlyPath(path) {
  return path.startsWith('docs/') || path.toLowerCase().endsWith('.md');
}

/** 바뀐 파일이 모두 문서면 빌드를 건너뛴다. 바뀐 파일이 없으면(같은 커밋 다시 배포 등) 건너뛰지 않는다 */
export function shouldSkipBuild(changedFiles) {
  return changedFiles.length > 0 && changedFiles.every(isDocsOnlyPath);
}

/** 운영 배포인데 커밋한 지 이만큼(분) 지났으면 사람이 다시 배포를 누른 것으로 본다 */
export const REDEPLOY_AFTER_MINUTES = 30;

/**
 * 사람이 다시 배포를 누른 것인지. Vercel이 알려 주지 않아서 시각으로 본다. main은 머지하자마자 배포를 시작하니,
 * 커밋한 지 오래됐으면 머지 때문에 시작한 배포가 아니다. 커밋 시각을 모르면 아니라고 본다
 */
export function isRedeploy({ target, committedAt, now }) {
  if (target !== 'production' || !Number.isFinite(committedAt)) return false;
  return now - committedAt > REDEPLOY_AFTER_MINUTES * 60_000;
}

/** 빌드할지 정하고 그 이유. previousSha가 없거나 바뀐 파일을 읽지 못하거나 사람이 다시 배포한 것이면 빌드한다 */
export function decideBuild(previousSha, readChangedFiles, redeploy = false) {
  if (!previousSha) return { build: true, reason: '이 브랜치의 첫 배포라서 빌드해요' };
  let files;
  try {
    files = readChangedFiles(previousSha);
  } catch {
    return { build: true, reason: '마지막 배포의 커밋을 찾지 못해서 빌드해요' };
  }
  if (shouldSkipBuild(files)) {
    if (redeploy) return { build: true, reason: '문서만 바뀌었지만 다시 배포한 것이라 빌드해요' };
    return { build: false, reason: `문서만 바뀌어서 빌드하지 않아요(${files.length}개 파일)` };
  }
  return { build: true, reason: '앱 파일이 바뀌어서 빌드해요' };
}

function changedFilesSince(previousSha) {
  const output = execFileSync('git', ['diff', '--name-only', previousSha, 'HEAD'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** 배포하는 커밋의 시각(ms). 읽지 못하면 NaN */
function readCommittedAt() {
  try {
    const output = execFileSync('git', ['log', '-1', '--format=%ct'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return Number.parseInt(output, 10) * 1000;
  } catch {
    return Number.NaN;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const redeploy = isRedeploy({
    target: process.env.VERCEL_ENV,
    committedAt: readCommittedAt(),
    now: Date.now(),
  });
  const { build, reason } = decideBuild(
    process.env.VERCEL_GIT_PREVIOUS_SHA,
    changedFilesSince,
    redeploy,
  );
  console.log(reason);
  process.exit(build ? 1 : 0);
}
