// 주간 사용량 표시 검사 훅(scripts/weekly-usage-hook.mjs)이 GitHub 글 올리기만 골라, 최근 읽은 값과 같은 표시가 있을 때만 통과시키는지 확인한다.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  bodyFiles,
  evaluate,
  FRESH_MS,
  isGithubPost,
  latestReading,
  localPath,
  markerLine,
  readingFromResult,
  runHook,
  USAGE_TOOL,
} from '../../scripts/weekly-usage-hook.mjs';

const RESET = '2026-12-05T21:00:00.156Z';
const plan = (percentUsed: number, resetsAt = RESET) => ({
  status: 'ok',
  plan: 'Pro',
  windows: [
    { label: '5-hour limit', percentUsed: 25, resetsAt: '2026-11-29T16:50:00.156Z', resetsIn: '4h 20m' },
    { label: 'Weekly · all models', percentUsed, resetsAt, resetsIn: '6d 8h' },
  ],
});
// 실제 세션 기록(JSONL)과 같은 모양: 도구 호출은 assistant 줄, 결과는 user 줄의 tool_result(JSON 글)
const useLine = (id: string, at: string, name = USAGE_TOOL) =>
  JSON.stringify({ type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] } });
const resultLine = (id: string, at: string, result: unknown) => {
  const content = [{ type: 'text', text: JSON.stringify(result, null, 2) }];
  return JSON.stringify({
    type: 'user',
    timestamp: at,
    message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content }] },
    toolUseResult: content,
  });
};
const transcriptOf = (...lines: string[]) => `${lines.join('\n')}\n`;
const mark = (left: number, reset = RESET) => `<!-- weekly-usage: left=${left} reset=${reset} -->`;

const now = new Date('2026-11-29T12:40:00Z');
const fresh = { status: 'ok' as const, left: 69, resetAt: RESET, at: '2026-11-29T12:29:14.424Z' };

describe('isGithubPost: GitHub에 글을 새로 올리는 명령만 고른다', () => {
  it.each([
    'gh pr create --title "feat: 검색" --body-file pr.md',
    'gh issue create --title "[schema] S-111" --label schema --body-file C:/x/issue.md',
    'gh issue comment 279 --body-file c.md',
    'cd /c/Users/dongh/toori-worktrees/admin && gh pr comment 653 -F body.md',
    'gh pr review 645 --approve',
    'gh pr review 645 --request-changes --body-file review.md',
    'gh pr close 621 --delete-branch --comment "653으로 합쳐 머지했어요"',
    'gh issue close 7 -c "끝났어요"',
    "gh pr comment 5 --body-file - <<'EOF'\n확인했어요\nEOF",
    "cat <<'EOF' | gh issue comment 5 --body-file -\n확인했어요\nEOF",
    'gh api repos/nnoinn/toori/issues/5/comments -F body=@c.md',
    'gh api repos/nnoinn/toori/issues/5/comments -f body="확인했어요"',
    `gh api graphql -f query='mutation { addComment(input: {subjectId: "x", body: "y"}) { clientMutationId } }'`,
  ])('올리는 명령: %s', (command) => {
    expect(isGithubPost(command)).toBe(true);
  });

  it.each([
    'gh pr view 645 --json body',
    'gh pr merge 645 --squash --admin',
    'gh pr close 621 --delete-branch',
    'gh pr edit 645 --body-file pr.md',
    'gh issue list --state open',
    'gh api repos/nnoinn/toori/issues/5/comments',
    'gh api -X PATCH repos/nnoinn/toori/issues/comments/1 -f body="고친 글"',
    'gh api graphql -f query=\'query { viewer { login } }\'',
    'git commit -m "docs: gh pr comment 쓰는 법"',
    "cat > note.md <<'EOF'\ngh pr comment 5 --body 예시\nEOF",
    "$body = @'\ngh issue comment 5 --body 예시\n'@",
    'npm run inbox',
  ])('올리지 않는 명령: %s', (command) => {
    expect(isGithubPost(command)).toBe(false);
  });
});

describe('bodyFiles와 localPath: 본문 파일을 찾는다', () => {
  it('--body-file, gh pr/issue의 -F, body=@파일을 읽고 표준 입력(-)은 뺀다', () => {
    expect(bodyFiles('gh pr comment 5 --body-file "C:/a b/c.md"')).toEqual(['C:/a b/c.md']);
    expect(bodyFiles('gh issue comment 5 -F c.md')).toEqual(['c.md']);
    expect(bodyFiles('gh issue comment 5 --body-file -')).toEqual([]);
    expect(bodyFiles('gh api repos/o/r/issues/5/comments -F body=@d.md -F page=2')).toEqual(['d.md']);
  });

  it('Windows에서는 Git Bash의 /c/… 경로와 /tmp를 바꾸고, 환경변수를 푼다', () => {
    expect(localPath('/c/Users/x/a.md', {}, 'win32')).toBe('C:/Users/x/a.md');
    expect(localPath('/tmp/a.md', {}, 'win32')).toBe(`${os.tmpdir().replace(/\\/g, '/')}/a.md`);
    expect(localPath('"$SCRATCH/a.md"', { SCRATCH: '/home/u/s' }, 'linux')).toBe('/home/u/s/a.md');
    expect(localPath('/c/Users/x/a.md', {}, 'linux')).toBe('/c/Users/x/a.md');
  });
});

describe('readingFromResult: 사용량 도구 결과에서 주간 값을 읽는다', () => {
  it('"Weekly · all models"의 100 − percentUsed와 초기화 시각', () => {
    expect(readingFromResult([{ type: 'text', text: JSON.stringify({ plan: plan(31) }) }])).toEqual({
      status: 'ok',
      left: 69,
      resetAt: RESET,
    });
    expect(readingFromResult({ plan: plan(30.6) })).toMatchObject({ status: 'ok', left: 69 });
  });

  it('한도를 읽을 수 없는 계정은 unavailable, 모양이 다르면 unparsed', () => {
    expect(readingFromResult([{ type: 'text', text: JSON.stringify({ plan: { status: 'unavailable' } }) }])).toEqual({
      status: 'unavailable',
    });
    expect(readingFromResult([{ type: 'text', text: '도구 오류' }])).toEqual({ status: 'unparsed' });
    expect(readingFromResult([{ type: 'text', text: JSON.stringify({ plan: { status: 'ok', windows: [] } }) }])).toEqual({
      status: 'unparsed',
    });
  });
});

describe('latestReading: 세션 기록에서 가장 최근에 읽은 값', () => {
  it('가장 최근 호출의 결과를 쓴다', () => {
    const transcript = transcriptOf(
      useLine('toolu_1', '2026-11-29T06:30:07Z'),
      resultLine('toolu_1', '2026-11-29T06:30:09Z', { plan: plan(15) }),
      useLine('toolu_2', '2026-11-29T12:29:13Z'),
      resultLine('toolu_2', '2026-11-29T12:29:14Z', { plan: plan(31) }),
    );
    expect(latestReading(transcript, now)).toEqual({ status: 'ok', left: 69, resetAt: RESET, at: '2026-11-29T12:29:14Z' });
  });

  it('다른 도구 결과에 같은 글이 찍혀 있어도 보지 않는다', () => {
    const transcript = transcriptOf(
      useLine('toolu_1', '2026-11-29T12:00:00Z'),
      resultLine('toolu_1', '2026-11-29T12:00:01Z', { plan: plan(31) }),
      useLine('toolu_bash', '2026-11-29T12:10:00Z', 'Bash'),
      resultLine('toolu_bash', '2026-11-29T12:10:01Z', { plan: plan(1) }),
    );
    expect(latestReading(transcript, now)).toMatchObject({ status: 'ok', left: 69 });
  });

  it('결과가 아직 없으면 pending, 2분이 지나도 없으면 unparsed(막지 않는다)', () => {
    expect(latestReading(transcriptOf(useLine('toolu_1', '2026-11-29T12:39:30Z')), now)).toEqual({
      status: 'pending',
      at: '2026-11-29T12:39:30Z',
    });
    expect(latestReading(transcriptOf(useLine('toolu_1', '2026-11-29T12:30:00Z')), now)).toMatchObject({
      status: 'unparsed',
    });
  });

  it('호출 줄의 시각이 결과보다 늦게 적혀 있어도(같은 순간) 결과를 쓴다', () => {
    const transcript = transcriptOf(
      useLine('toolu_1', '2026-11-29T12:29:14.002Z'),
      resultLine('toolu_1', '2026-11-29T12:29:14.001Z', { plan: plan(31) }),
    );
    expect(latestReading(transcript, now)).toMatchObject({ status: 'ok', left: 69 });
  });

  it('도구 이름은 있는데 모양이 바뀌었으면 unparsed, 부른 적이 없으면 null', () => {
    const changed = JSON.stringify({ timestamp: '2026-11-29T12:35:00Z', call: { kind: 'mcp', name: USAGE_TOOL } });
    expect(latestReading(transcriptOf(changed), now)).toEqual({ status: 'unparsed', at: '2026-11-29T12:35:00Z' });
    expect(latestReading(transcriptOf(useLine('toolu_bash', '2026-11-29T12:10:00Z', 'Bash')), now)).toBeNull();
  });
});

describe('evaluate: 올려도 되는지', () => {
  const line = markerLine(fresh);
  const run = (command: string, files: { file: string; text: string | null }[] = [], reading: unknown = fresh) =>
    evaluate({ command, reading: reading as never, files, now });

  it('최근 읽은 값과 같은 표시가 있으면 통과한다(남은 %는 1 차이까지)', () => {
    expect(run(`gh issue comment 5 --body "확인했어요 ${mark(69)}"`)).toEqual({ ok: true });
    expect(run(`gh issue comment 5 --body "확인했어요 ${mark(70)}"`)).toEqual({ ok: true });
    expect(run('gh issue comment 5 --body-file c.md', [{ file: 'c.md', text: `확인했어요\n\n${mark(69)}\n` }])).toEqual({ ok: true });
  });

  it('읽은 지 30분이 지났거나 읽은 적이 없으면 먼저 사용량 도구를 부르게 한다', () => {
    const stale = { ...fresh, at: new Date(now.getTime() - FRESH_MS - 1000).toISOString() };
    for (const reading of [null, stale]) {
      const result = run(`gh issue comment 5 --body "${mark(69)}"`, [], reading);
      expect(result.ok).toBe(false);
      expect(result).toMatchObject({ reason: expect.stringContaining(USAGE_TOOL) });
    }
  });

  it('표시가 없거나, 코드로만 적었거나, 값이 다르면 넣을 줄을 알려 주며 막는다', () => {
    const cases = [
      run('gh issue comment 5 --body "확인했어요"'),
      run('gh issue comment 5 --body-file c.md', [{ file: 'c.md', text: `예시: \`${mark(69)}\`` }]),
      run(`gh issue comment 5 --body "${mark(85, '2026-12-05T20:59:59.634Z')}"`),
      run(`gh issue comment 5 --body "${mark(69, '2026-12-12T21:00:00Z')}"`),
      run('gh issue comment 5 --body-file c.md', [{ file: 'c.md', text: null }]),
    ];
    for (const result of cases) {
      expect(result.ok).toBe(false);
      expect(result).toMatchObject({ reason: expect.stringContaining(line) });
    }
  });

  it('결과를 기다리는 중이면 막고, 한도를 읽을 수 없거나 결과를 못 읽었으면 통과시킨다', () => {
    expect(run('gh issue comment 5 --body "확인"', [], { status: 'pending', at: '2026-11-29T12:39:30Z' }).ok).toBe(false);
    expect(run('gh issue comment 5 --body "확인"', [], { status: 'unavailable', at: '2026-11-29T12:39:30Z' })).toEqual({ ok: true });
    expect(run('gh issue comment 5 --body "확인"', [], { status: 'unparsed', at: '2026-11-29T12:39:30Z' })).toEqual({ ok: true });
  });
});

describe('runHook과 훅 실행', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-hook-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const transcript = path.join(dir, 'session.jsonl');
  fs.writeFileSync(
    transcript,
    transcriptOf(useLine('toolu_1', '2026-11-29T12:29:13Z'), resultLine('toolu_1', '2026-11-29T12:29:14Z', { plan: plan(31) })),
  );
  fs.writeFileSync(path.join(dir, 'ok.md'), `확인했어요\n\n${mark(69)}\n`);
  fs.writeFileSync(path.join(dir, 'none.md'), '확인했어요\n');
  const desktop = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' };
  const input = (command: string, transcriptPath = transcript) => ({
    tool_name: 'Bash',
    tool_input: { command },
    transcript_path: transcriptPath,
    cwd: dir,
  });

  it('Claude 앱에서 GitHub에 올리는 명령만 검사한다', () => {
    expect(runHook(input('gh issue comment 5 --body-file none.md'), { env: desktop, now })).toMatchObject({
      ok: false,
      reason: expect.stringContaining(mark(69)),
    });
    expect(runHook(input('gh issue comment 5 --body-file ok.md'), { env: desktop, now })).toEqual({ ok: true });
    expect(runHook(input('gh pr view 5'), { env: desktop, now })).toEqual({ ok: true });
    // 사용량 도구가 없는 곳(터미널 등)과 세션 기록을 못 읽을 때는 막지 않는다
    expect(runHook(input('gh issue comment 5 --body-file none.md'), { env: { CLAUDE_CODE_ENTRYPOINT: 'cli' }, now })).toEqual({
      ok: true,
    });
    expect(runHook(input('gh issue comment 5 --body-file none.md', path.join(dir, 'missing.jsonl')), { env: desktop, now })).toEqual({
      ok: true,
    });
  });

  it('막을 때는 exit 2와 넣을 줄을 내보낸다(훅은 지금 시각으로 판단한다)', () => {
    const script = path.resolve('scripts/weekly-usage-hook.mjs');
    // 도구 호출이 먼저, 결과가 나중이다(실제 세션 기록과 같은 순서)
    const calledAt = new Date().toISOString();
    const readAt = new Date(Date.parse(calledAt) + 1000).toISOString();
    fs.appendFileSync(
      transcript,
      `${useLine('toolu_2', calledAt)}
${resultLine('toolu_2', readAt, { plan: plan(31) })}
`,
    );
    const exec = (command: string) =>
      spawnSync(process.execPath, [script], {
        input: JSON.stringify(input(command)),
        env: { ...process.env, ...desktop },
        encoding: 'utf8',
      });
    const blocked = exec('gh issue comment 5 --body-file none.md');
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain(mark(69));
    expect(exec('gh issue comment 5 --body-file ok.md').status).toBe(0);
    expect(exec('ls').status).toBe(0);
  });

  it('.claude/settings.json이 Bash·PowerShell 명령마다 이 훅을 부른다', () => {
    const settings = JSON.parse(fs.readFileSync('.claude/settings.json', 'utf8'));
    const entries = settings.hooks.PreToolUse as { matcher: string; hooks: { command: string }[] }[];
    const entry = entries.find((e) => e.hooks.some((h) => h.command === 'node scripts/weekly-usage-hook.mjs'));
    expect(entry).toBeDefined();
    expect(new RegExp(`^(?:${entry!.matcher})$`).test('Bash')).toBe(true);
    expect(new RegExp(`^(?:${entry!.matcher})$`).test('PowerShell')).toBe(true);
  });
});
