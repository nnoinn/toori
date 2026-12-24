// 이름으로 정한 브랜치(12/24 nnoinn). docs/…(문서만)와 check/…(일부러 틀리게 해 보는 곳)는 Vercel 배포를 만들지 않는다.
// 무료 플랜은 24시간에 100번까지만 배포할 수 있고, 넘으면 운영 배포까지 막히기 때문이다(docs/tech-guide.md 8장 "하루 배포 횟수").
// check/…는 PR 없이 푸시만 해도 검사가 돌아야 하고, 그 틀린 코드의 결과가 레포(Issue·릴리스)에 올라가면 안 된다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CHECK_PREFIX } from '../../scripts/branches.mjs';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8').replaceAll(
    '\r\n',
    '\n',
  );

/** 워크플로 글에서 작업(jobs 아래 두 칸 들여쓴 이름)마다 나눈다 */
function jobsOf(workflow: string) {
  const jobs = workflow.slice(workflow.indexOf('\njobs:\n') + '\njobs:\n'.length);
  return jobs
    .split(/^(?= {2}[\w-]+:$)/m)
    .filter((block) => /^ {2}[\w-]+:$/m.test(block))
    .map((block) => ({ name: block.slice(2, block.indexOf(':')), block }));
}

describe('배포를 만들지 않는 브랜치', () => {
  it('docs/…와 check/…만 배포를 끄고, main과 기능 브랜치는 그대로 배포한다', () => {
    const config = JSON.parse(read('vercel.json'));
    expect(config.git.deploymentEnabled).toEqual({
      'docs/**': false,
      [`${CHECK_PREFIX}**`]: false,
    });
  });
});

describe.each(['ci.yml', 'e2e.yml'])('check/… 브랜치의 검사: %s', (file) => {
  const workflow = read(`.github/workflows/${file}`);

  it('PR 없이 푸시만 해도 돈다', () => {
    expect(workflow).toContain(`\n  push:\n    branches: [main, '${CHECK_PREFIX}**']\n`);
  });

  it('레포에 쓰는 작업(알림 Issue, 매뉴얼 사진)은 main에서만 돈다', () => {
    const writers = jobsOf(workflow).filter(({ block }) => /^ +[\w-]+: write$/m.test(block));
    expect(writers).toHaveLength(1);
    for (const { block } of writers) {
      expect(block).toMatch(/^ {4}if: .*github\.ref == 'refs\/heads\/main'/m);
    }
  });
});
