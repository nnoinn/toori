// 주간 돌연변이 테스트가 보는 파일 목록(stryker.config.mjs의 mutate)이 낡지 않았는지 본다.
// 규칙 파일(…rules.ts)을 새로 만들고 목록에 더하지 않으면 그 파일은 조용히 빠진다. 12/27에 보니 규칙 파일 65개 가운데 29개가 빠져 있었다.
// 걸리면: mutate에 한 줄을 더한다(주소 폴더 [slotId]는 *로 쓴다). DB가 있어야 도는 테스트만 지키는 파일이면 아래 SKIPPED에 이유를 적는다.

import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import stryker from '../../stryker.config.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** 돌연변이 테스트에서 빼는 규칙 파일과 이유 */
const SKIPPED: Readonly<Record<string, string>> = {};

const find = (pattern: string) =>
  globSync(pattern, { cwd: ROOT }).map((file) => file.replaceAll('\\', '/'));

const patterns = (stryker.mutate ?? []).filter((pattern) => pattern !== undefined);
const listed = new Set(patterns.flatMap(find));
const ruleFiles = find('src/**/*rules.ts');

describe('주간 돌연변이 테스트가 보는 파일', () => {
  it('규칙 파일은 모두 목록에 있거나, 빼는 이유가 적혀 있다', () => {
    expect(ruleFiles.length).toBeGreaterThan(50);
    expect(ruleFiles.filter((file) => !listed.has(file) && !SKIPPED[file])).toEqual([]);
  });

  it('목록에 적은 파일은 모두 있다. 이름이 바뀌거나 지운 파일은 줄도 같이 고친다', () => {
    expect(patterns.filter((pattern) => find(pattern).length === 0)).toEqual([]);
    expect(Object.keys(SKIPPED).filter((file) => !ruleFiles.includes(file))).toEqual([]);
  });
});
