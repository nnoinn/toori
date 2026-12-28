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

const readWorkflow = (file: string) => read(`.github/workflows/${file}`);

/** 워크플로의 작업(jobs 아래 두 칸 들여쓴 이름) 중 레포에 쓰는 권한이 있는 것 */
function writersOf(file: string) {
  const workflow = readWorkflow(file);
  const jobs = workflow.slice(workflow.indexOf('\njobs:\n') + '\njobs:\n'.length);
  return jobs
    .split(/^(?= {2}[\w-]+:$)/m)
    .filter((block) => /^ {2}[\w-]+:$/m.test(block))
    .map((block) => ({ name: block.slice(2, block.indexOf(':')), block }))
    .filter(({ block }) => /^ +[\w-]+: write$/m.test(block));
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

const CHECKS = ['ci.yml', 'e2e.yml'];

describe('check/… 브랜치의 검사', () => {
  it.each(CHECKS)('PR 없이 푸시만 해도 돈다: %s', (file) => {
    expect(readWorkflow(file)).toContain(`\n  push:\n    branches: [main, '${CHECK_PREFIX}**']\n`);
  });
});

describe('레포에 쓰는 작업은 main에서만 돈다', () => {
  it('매뉴얼 사진 올리기(e2e.yml). 검사 자체는 레포에 쓰지 않는다', () => {
    expect(writersOf('ci.yml')).toEqual([]);
    const [upload, ...others] = writersOf('e2e.yml');
    expect(upload.name).toBe('manual-screens');
    expect(upload.block).toMatch(/^ {4}if: .*github\.ref == 'refs\/heads\/main'/m);
    expect(others).toEqual([]);
  });

  it('검사 실패 알림(main-alert.yml)은 main에 들어간 커밋의 두 검사를 모두 본다', () => {
    const [alert, ...others] = writersOf('main-alert.yml');
    expect(alert.block).toMatch(/^ {4}if: github\.event\.workflow_run\.event == 'push'$/m);
    expect(others).toEqual([]);
    // 검사의 이름이 여기 적은 것과 다르면 알림이 조용히 멈춘다
    const names = CHECKS.map((file) => readWorkflow(file).match(/^name: (.+)$/m)?.[1]);
    expect(readWorkflow('main-alert.yml')).toContain(
      `\n  workflow_run:\n    workflows: [${names.join(', ')}]\n    types: [completed]\n    branches: [main]\n`,
    );
  });
});
