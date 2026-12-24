// 세션 시작 브리핑
// - 로컬 main을 GitHub 최신으로 맞춘다(fast-forward만, 작업 중인 파일은 건드리지 않음)
// - 지난 세션 이후 머지된 변경, 새 팀 공지, 바뀐 규칙·문서, 현재 브랜치 상태, 내 PR·Issue 상태를 모은다
// - PR이 끝났는데 남은 브랜치를 알려 준다(로컬은 모두, GitHub는 nnoinn. 기준은 scripts/branches.mjs)
// - nnoinn에게는 GitHub 보안 알림도 알려 준다(scripts/security-alerts.mjs)
// - SessionStart 훅(.claude/settings.json)에서 실행되면 결과를 Claude의 컨텍스트로 넘긴다
// 수동 실행: node scripts/session-start.mjs --print
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { isCheckBranch, localCleanup, parseRefs, remoteLeftovers, renderLocalCleanup, renderRemoteLeftovers } from './branches.mjs';
import { collectWaiting, fetchRepo, renderFor } from './inbox.mjs';
import { ALERTS_JQ, renderSecretAlerts, renderSecurityAlerts, SECRET_ALERTS_JQ, SECRET_ALERTS_PATH } from './security-alerts.mjs';

const PRINT = process.argv.includes('--print');
const cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd();

function run(cmd, args, timeout = 15000) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, windowsHide: true });
  return { ok: r.status === 0 && !r.error, out: (r.stdout || '').trim() };
}
const git = (...args) => run('git', args);
const ghJson = (...args) => {
  const r = run('gh', args, 12000);
  if (!r.ok) return null;
  try { return JSON.parse(r.out || 'null'); } catch { return null; }
};

const REVIEW_LABEL = {
  CHANGES_REQUESTED: '수정 요청됨 → 가장 먼저 반영',
  APPROVED: '승인됨 → 머지 대기',
  REVIEW_REQUIRED: '리뷰 대기',
};

function briefing() {
  if (!git('rev-parse', '--show-toplevel').ok) return null;

  const sections = [];
  const notes = [];
  const commonDir = git('rev-parse', '--git-common-dir').out;
  const stateFile = path.resolve(cwd, commonDir, 'toori-last-seen');
  const oldStateFile = path.resolve(cwd, commonDir, 'jupjup-last-seen'); // 10/12 이름 변경 전 기록
  const seenFile = existsSync(stateFile) ? stateFile : oldStateFile;
  const lastSeen = existsSync(seenFile) ? readFileSync(seenFile, 'utf8').trim() : '';

  if (!run('git', ['fetch', 'origin', '--prune', '--quiet'], 25000).ok) {
    notes.push('GitHub에서 최신 정보를 받지 못했다(인터넷 또는 gh 로그인 확인 필요). 아래는 마지막으로 받은 정보 기준이다.');
  }
  const originMain = git('rev-parse', '--verify', '--quiet', 'origin/main').out;
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD').out;
  const dirty = git('status', '--porcelain').out.split('\n').filter(Boolean).length;

  // 1) 로컬 main 최신화: fast-forward만 한다
  if (originMain) {
    if (branch === 'main') {
      if (dirty === 0) {
        if (!git('merge', '--ff-only', '--quiet', 'origin/main').ok) {
          notes.push('로컬 main을 최신으로 맞추지 못했다(fast-forward 불가). main에 직접 커밋한 것이 있는지 확인한다.');
        }
      } else {
        notes.push(`main 브랜치에 커밋 안 된 변경이 ${dirty}개 있다. main에서는 작업하지 않으므로, 새 브랜치로 옮기도록 안내한다.`);
      }
    } else if (
      git('merge-base', '--is-ancestor', 'main', 'origin/main').ok &&
      // 다른 폴더(worktree)에 main이 열려 있으면 그 폴더 파일과 어긋나므로 건드리지 않는다
      !git('worktree', 'list', '--porcelain').out.split('\n').includes('branch refs/heads/main')
    ) {
      git('update-ref', 'refs/heads/main', 'origin/main');
    }
  }

  // 2) 지난 세션 이후 main에 들어온 것
  const known = lastSeen && git('cat-file', '-e', `${lastSeen}^{commit}`).ok;
  if (originMain && known && lastSeen !== originMain) {
    const merged = git('log', '--format=- %s', `${lastSeen}..${originMain}`).out;
    if (merged) sections.push(['지난 세션 이후 main에 머지된 변경', merged]);

    const changed = git('diff', '--name-only', lastSeen, originMain).out.split('\n')
      .filter((f) => /^(CLAUDE\.md|docs\/|\.env\.example|package\.json|\.claude\/)/.test(f));
    if (changed.length) {
      sections.push(['바뀐 규칙·문서·설정 파일 (지금 다시 읽는다)', changed.map((f) => `- ${f}`).join('\n')]);
    }

    const added = git('diff', '--unified=0', lastSeen, originMain, '--', 'docs/announcements.md').out
      .split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n').trim();
    if (added) sections.push(['새 팀 공지 (docs/announcements.md)', added]);
  } else if (originMain && !known) {
    // 처음 실행: 가장 최근 공지 하나를 보여준다
    const text = git('show', `${originMain}:docs/announcements.md`).out;
    const latest = text.split(/\n(?=## \d{4}-\d{2}-\d{2})/).find((s) => /^## \d{4}-\d{2}-\d{2}/.test(s));
    if (latest) sections.push(['가장 최근 팀 공지 (처음 실행이라 최신 1건만)', latest.trim()]);
  }

  // 3) 현재 작업 상태
  const status = [`- 현재 브랜치: ${branch}`, `- 커밋 안 된 변경: ${dirty}개`];
  if (branch !== 'main' && branch !== 'HEAD') {
    const upstream = git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
    if (upstream.ok) {
      status.push(`- 아직 푸시 안 한 커밋: ${git('rev-list', '--count', '@{u}..HEAD').out || 0}개`);
    } else {
      status.push('- 이 브랜치는 아직 GitHub에 올린 적이 없다');
    }
    if (originMain) {
      const behind = Number(git('rev-list', '--count', `HEAD..${originMain}`).out || 0);
      if (behind > 0) status.push(`- main에 이 브랜치에 없는 커밋이 ${behind}개 있다. PR 전에 main을 합치도록 제안한다`);
    }
  }
  sections.push(['현재 작업 상태', status.join('\n')]);

  // 4) GitHub: 내 PR, 리뷰할 PR(nnoinn), 배정된 Issue
  const login = run('gh', ['api', 'user', '--jq', '.login'], 10000);
  if (!login.ok) {
    notes.push('gh 로그인 정보를 읽지 못해 PR·Issue 상태를 확인하지 못했다. 필요하면 `gh auth status`로 확인한다.');
  } else {
    const me = login.out;
    // 나에게 온 요청: 누가 @로 불렀는데 아직 답하지 않은 글, 내 PR 수정 요청, (nnoinn) 리뷰할 PR. 기준은 scripts/inbox.mjs
    try {
      const waiting = renderFor(me, collectWaiting(fetchRepo({ cwd, timeout: 15000 })));
      if (waiting) sections.unshift(['나에게 온 요청 (아직 답하지 않음. 가장 먼저 사용자에게 알리고 하나씩 처리한다)', waiting]);
    } catch {
      notes.push('나에게 온 요청(팀 확인 대기 목록)을 불러오지 못했다. `npm run inbox`로 다시 확인한다.');
    }
    const myPrs = ghJson('pr', 'list', '--author', '@me', '--state', 'open', '--json', 'number,title,reviewDecision,isDraft') || [];
    if (myPrs.length) {
      sections.push(['내 열린 PR', myPrs.map((p) => `- #${p.number} ${p.title} — ${p.isDraft ? '초안' : (REVIEW_LABEL[p.reviewDecision] || '리뷰 대기')}`).join('\n')]);
    }
    if (me === 'nnoinn') {
      const all = ghJson('pr', 'list', '--state', 'open', '--json', 'number,title,author,reviewDecision') || [];
      const others = all.filter((p) => p.author?.login !== me);
      if (others.length) {
        sections.push(['리뷰할 팀원 PR', others.map((p) => `- #${p.number} ${p.title} (${p.author?.login}) — ${REVIEW_LABEL[p.reviewDecision] || '리뷰 대기'}`).join('\n')]);
      }
      // 쓰는 패키지에서 알려진 보안 문제(12/24). 레포 관리자만 읽을 수 있다
      const alerts = ghJson('api', 'repos/{owner}/{repo}/dependabot/alerts?state=open&per_page=100', '--jq', ALERTS_JQ);
      if (!alerts) notes.push('GitHub 보안 알림을 읽지 못했다. 레포의 Security 탭 > Dependabot alerts에서 확인한다.');
      else if (alerts.length) {
        sections.push(['GitHub 보안 알림 (고치는 법은 docs/tech-guide.md 8장 "패키지 보안 알림". 공개 글에 옮기지 않는다)', renderSecurityAlerts(alerts)]);
      }
      // 레포에 올라간 비밀 키(12/24). 지워도 이미 누가 봤을 수 있어서 가장 먼저 알린다
      const secrets = ghJson('api', SECRET_ALERTS_PATH, '--jq', SECRET_ALERTS_JQ);
      if (!secrets) notes.push('비밀 키 알림을 읽지 못했다. 레포의 Security 탭 > Secret scanning alerts에서 확인한다.');
      else if (secrets.length) {
        sections.unshift(['레포에 올라간 비밀 키 (가장 먼저 사용자에게 알린다. 그 키를 바로 새로 발급해 바꾸고 예전 키를 못 쓰게 한다. docs/tech-guide.md 8장 "비밀 키 검사". 공개 글에 옮기지 않는다)', renderSecretAlerts(secrets)]);
      }
    }
    // 아직 PR이 없는 내 작업: main에 없는 커밋이 있는데 어떤 PR도 없는 로컬 브랜치(마지막 커밋이 내 것만)
    // PR이 300개를 넘어서(11/24 약 490개) 1000개까지 받는다. 300개만 받으면 예전 PR의 브랜치를 PR 없음으로 잘못 본다
    const allPrs = ghJson('pr', 'list', '--state', 'all', '--limit', '1000', '--json', 'number,headRefName,headRefOid,state') || [];
    const withPr = new Set(allPrs.map((p) => p.headRefName));
    const myEmail = git('config', 'user.email').out;
    const unpr = [];
    const checks = [];
    for (const b of git('for-each-ref', '--format=%(refname:short)', 'refs/heads').out.split('\n').filter(Boolean)) {
      if (b === 'main' || withPr.has(b) || !originMain) continue;
      if (git('log', '-1', '--format=%ae', b).out !== myEmail) continue;
      const times = git('log', '--format=%ct', `${originMain}..${b}`).out.split('\n').filter(Boolean).map(Number);
      if (!times.length) continue;
      const days = Math.floor((Date.now() / 1000 - Math.min(...times)) / 86400);
      (isCheckBranch(b) ? checks : unpr).push(`- ${b}: main에 없는 커밋 ${times.length}개, 가장 오래된 커밋 ${days === 0 ? '오늘' : `${days}일 전`}`);
    }
    if (unpr.length) {
      sections.push(['아직 PR이 없는 내 브랜치 (기능 하나가 끝났으면 지금 PR을 올리자고 먼저 제안한다)', unpr.join('\n')]);
    }
    if (checks.length) {
      sections.push(['일부러 틀리게 해 본 브랜치 (check/…. PR을 만들지 않는다. 확인이 끝났으면 GitHub와 내 컴퓨터에서 지운다. 이어서 만든 작업이 섞여 있으면 지우지 말고 기능 브랜치로 옮긴다)', checks.join('\n')]);
    }
    // 끝난 브랜치(11/24): GitHub는 머지된 PR의 브랜치만 저절로 지운다. 닫은 PR의 브랜치와 로컬 브랜치는 남는다
    const openInFolders = git('worktree', 'list', '--porcelain').out.split('\n')
      .filter((l) => l.startsWith('branch refs/heads/')).map((l) => l.slice('branch refs/heads/'.length));
    const localBranches = parseRefs(git('for-each-ref', '--format=%(refname:short)%09%(objectname)', 'refs/heads').out);
    const cleanup = renderLocalCleanup(localCleanup(localBranches, allPrs, [branch, ...openInFolders]));
    if (cleanup) {
      sections.push(['지워도 되는 로컬 브랜치 (PR이 머지되거나 닫혔고 그 뒤 커밋이 없다. 커밋은 GitHub의 PR에 남는다. 사용자에게 한 줄로 알리고 `git branch -D`로 지운다)', cleanup]);
    }
    if (me === 'nnoinn') {
      const remoteBranches = parseRefs(git('for-each-ref', '--format=%(refname:lstrip=3)%09%(objectname)%09%(committerdate:iso-strict)%09%(authorname)', 'refs/remotes/origin').out);
      const leftovers = renderRemoteLeftovers(remoteLeftovers(remoteBranches, allPrs));
      if (leftovers) sections.push(['정리할 GitHub 브랜치 (닫은 PR의 브랜치는 닫은 사람이 바로 지운다. 남은 것은 일요일 주간 점검 때 비운다)', leftovers]);
    }

    const issues = ghJson('issue', 'list', '--assignee', '@me', '--state', 'open', '--json', 'number,title') || [];
    if (issues.length) sections.push(['나에게 배정된 Issue', issues.map((i) => `- #${i.number} ${i.title}`).join('\n')]);
    const mine = ghJson('issue', 'list', '--author', '@me', '--state', 'open', '--json', 'number,title,comments') || [];
    if (mine.length) {
      sections.push([
        '내가 올린 열린 Issue (답이 달렸으면 확인한다. 요청·질문이 모두 해결됐을 때만 닫을지 사용자에게 묻는다)',
        mine.map((i) => `- #${i.number} ${i.title} — 코멘트 ${i.comments?.length ?? 0}개`).join('\n'),
      ]);
    }
    sections.unshift(['사용자', `- GitHub: ${me}`]);
  }

  if (originMain) writeFileSync(stateFile, originMain);

  const header = [
    '[세션 시작 브리핑 — scripts/session-start.mjs가 자동으로 모은 정보]',
    'Claude가 할 일: 사용자의 첫 메시지에 답하기 전에 이 브리핑을 3~6줄로 먼저 알린다.',
    '우선순위: ① "나에게 온 요청"(답하거나, 사용자 결정이 필요하면 묻고, 지금 못 하면 "확인했어요, 언제 할게요"라도 남긴다)과 수정 요청된 내 PR ② 나에게 배정된 Issue와 새 공지의 "할 일" ③ PR이 없는 내 브랜치(기능 하나가 끝났으면 PR부터)와 지워도 되는 로컬 브랜치(한 줄로 알리고 지운다) ④ 바뀐 규칙·문서는 지금 다시 읽고 무엇이 바뀌었는지 한 줄 ⑤ 현재 브랜치 상태와 오늘의 다음 단계 제안.',
    '새 소식이 없으면 "새 소식 없음"이라고 한 줄만 말하고 바로 사용자 요청을 처리한다.',
  ];
  const body = sections.map(([title, text]) => `### ${title}\n${text}`).join('\n\n');
  const tail = notes.length ? `\n\n### 참고\n${notes.map((n) => `- ${n}`).join('\n')}` : '';
  return `${header.join('\n')}\n\n${body}${tail}`;
}

let text = null;
try {
  text = briefing();
} catch (e) {
  text = `[세션 시작 브리핑 실패] ${e?.message || e}\nClaude가 할 일: 사용자에게 브리핑을 불러오지 못했다고 한 줄 알리고, \`node scripts/session-start.mjs --print\`를 다시 실행해 본다.`;
}

if (text) {
  if (PRINT) {
    process.stdout.write(`${text}\n`);
  } else {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }));
  }
}
process.exit(0);
