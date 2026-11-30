// 주간 사용량 표시 검사 훅(11/29 nnoinn): GitHub에 글을 올리는 명령이면 글 끝의 <!-- weekly-usage: … --> 표시가
// 이 세션에서 30분 안에 사용량 도구(mcp__ccd_session_mgmt__get_usage)로 읽은 값과 같은지 본다.
// 표시가 없거나 값이 다르면 명령을 막고(exit 2) 넣을 줄을 알려 준다. Claude가 그 줄을 넣어 다시 올린다.
// - .claude/settings.json의 PreToolUse(Bash·PowerShell)가 부른다. 쓰는 법은 CLAUDE.md "GitHub에서 놓치지 않기"
// - 글 올리기로 보는 것: gh pr/issue create·comment·review, gh pr/issue close --comment, 글을 만드는 gh api
// - 읽은 값은 세션 기록(transcript)의 사용량 도구 결과에서 찾는다. Claude 앱(Code 탭)에만 그 도구가 있어서 앱에서만 검사한다
// - 사용량을 읽을 수 없는 계정(도구 결과가 status ok가 아님)이거나 기록 모양이 바뀌어 값을 못 찾으면 막지 않는다
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { parseWeeklyUsage } from './inbox.mjs';

export const USAGE_TOOL = 'mcp__ccd_session_mgmt__get_usage';
/** 이 시간 안에 읽은 값만 쓴다 */
export const FRESH_MS = 30 * 60 * 1000;
/** 도구를 불렀는데 이 시간이 지나도 결과가 없으면 기록 모양이 바뀐 것으로 보고 막지 않는다 */
const PENDING_MS = 2 * 60 * 1000;
/** 초기화 시각은 읽을 때마다 몇 초씩 달라질 수 있어서 이만큼은 같은 값으로 본다 */
const RESET_SLACK_MS = 10 * 60 * 1000;
/** 세션 기록은 100MB가 넘을 수 있어서 끝부분만 읽는다 */
const TAIL_BYTES = 16 * 1024 * 1024;

const time = (iso) => (iso ? Date.parse(iso) : Number.NaN);
const unquote = (text) => text.replace(/^(['"])([\s\S]*)\1$/, '$2');

/**
 * Claude 앱(Code 탭)에서 도는 세션인지. 사용량 도구는 앱에만 있다
 * @param {Record<string, string | undefined>} [env]
 */
export function isDesktopApp(env = process.env) {
  return env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop' || Boolean(env.CLAUDE_CODE_DESKTOP_APP_VERSION);
}

/** heredoc·here-string 본문을 지운다(본문 안에 적힌 gh 명령은 실행하는 것이 아니다) */
export function stripHeredocs(command) {
  return command
    .replace(/<<-?[ \t]*(['"]?)([A-Za-z_][\w-]*)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\r?\n|$)/g, '<<$2$3\n$2')
    .replace(/@'\r?\n[\s\S]*?\r?\n'@/g, "@''@")
    .replace(/@"\r?\n[\s\S]*?\r?\n"@/g, '@""@');
}

/** 따옴표 안의 글을 비운다(커밋 메시지처럼 따옴표 안에 적힌 gh 명령은 실행하는 것이 아니다) */
export function stripQuoted(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) return out;
      out += "''";
      i = end;
    } else if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' || text[j] === '`' ? 2 : 1;
      out += '""';
      i = j;
    } else {
      out += c;
    }
  }
  return out;
}

const START = String.raw`(?:^|[\s;&|(){}])`;
const GH_POST = [
  new RegExp(String.raw`${START}gh\s+(?:pr|issue)\s+(?:create|comment|review)\b`),
  new RegExp(String.raw`${START}gh\s+(?:pr|issue)\s+close\b[^\n;&|]*\s(?:-c|--comment)\b`),
];
const GH_API = new RegExp(String.raw`${START}gh\s+api\b`);
const API_MUTATION = /\b(?:addComment|addPullRequestReview|addPullRequestReviewComment|addPullRequestReviewThread|createIssue|createPullRequest)\b/;

/** GitHub에 글(PR·Issue·댓글·리뷰)을 새로 올리는 명령인지. 고치기(edit, PATCH)와 머지는 보지 않는다 */
export function isGithubPost(command) {
  const noHeredoc = stripHeredocs(command);
  const bare = stripQuoted(noHeredoc);
  if (GH_POST.some((re) => re.test(bare))) return true;
  if (!GH_API.test(bare)) return false;
  if (/(?:-X|--method)[\s=]*['"]?(?:GET|PATCH|PUT|DELETE)\b/i.test(noHeredoc)) return false;
  if (API_MUTATION.test(noHeredoc)) return true;
  const endpoint = /\/(?:comments|reviews|issues|pulls)\b/.test(noHeredoc);
  const body = /(?:-f|-F|--field|--raw-field)\s+['"]?body=|--input\b/.test(noHeredoc);
  return endpoint && body;
}

/** 명령이 본문으로 읽는 파일들(--body-file, gh pr/issue의 -F, body=@파일, --input). "-"(표준 입력)는 뺀다 */
export function bodyFiles(command) {
  const text = stripHeredocs(command);
  const arg = String.raw`("[^"]*"|'[^']*'|[^\s;&|)]+)`;
  const files = [];
  const add = (value) => {
    const file = unquote(value);
    if (file && file !== '-') files.push(file);
  };
  for (const m of text.matchAll(new RegExp(String.raw`(?:--body-file|--input)(?:\s+|=)${arg}`, 'g'))) add(m[1]);
  for (const m of text.matchAll(new RegExp(String.raw`(?:^|\s)(?:-F|--field)\s+${arg}`, 'g'))) {
    const value = unquote(m[1]);
    if (value.startsWith('body=@')) add(value.slice('body=@'.length));
    else if (!value.includes('=')) add(value);
  }
  return files;
}

/**
 * 명령에 적힌 경로를 이 컴퓨터의 경로로: 환경변수, ~, Git Bash의 /c/…와 /tmp/…
 * @param {string} file
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [platform]
 */
export function localPath(file, env = process.env, platform = process.platform) {
  let out = unquote(file)
    .replace(/\$\{(\w+)\}|\$env:(\w+)|\$(\w+)|%(\w+)%/g, (m, a, b, c, d) => env[a ?? b ?? c ?? d] ?? m)
    .replace(/^~(?=[\\/]|$)/, os.homedir());
  if (platform !== 'win32') return out;
  const drive = out.match(/^\/([a-zA-Z])\/(.*)$/);
  if (drive) return `${drive[1].toUpperCase()}:/${drive[2]}`;
  return out.replace(/^\/tmp(?=\/|$)/, os.tmpdir().replace(/\\/g, '/'));
}

/** 본문 파일 내용. 상대 경로는 세션 폴더와 명령 안의 cd 폴더에서 찾는다. 못 찾으면 null */
export function readBodyFile(file, cwd, command) {
  const target = localPath(file);
  const dirs = path.isAbsolute(target)
    ? ['']
    : [cwd, ...[...command.matchAll(/(?:^|[\s;&|(])cd\s+("[^"]*"|'[^']*'|[^\s;&|)]+)/g)].map((m) => localPath(m[1]))];
  for (const dir of dirs.filter((d) => d !== undefined)) {
    try {
      return fs.readFileSync(dir ? path.resolve(dir, target) : target, 'utf8');
    } catch {
      // 다음 폴더에서 찾는다
    }
  }
  return null;
}

/**
 * 사용량 도구 결과에서 주간 사용량("Weekly · all models")을 읽는다
 * @returns {{ status: 'ok', left: number, resetAt: string } | { status: 'unavailable' } | { status: 'unparsed' }}
 */
export function readingFromResult(content) {
  /** 결과는 글(JSON 문자열)로 올 때와 객체로 올 때가 있어서 둘 다 찾는다 */
  const plans = [];
  const walk = (value, depth = 0) => {
    if (depth > 6) return;
    if (typeof value === 'string') {
      try {
        walk(JSON.parse(value), depth + 1);
      } catch {
        // JSON이 아닌 글은 넘어간다
      }
    } else if (Array.isArray(value)) {
      value.forEach((v) => walk(v, depth + 1));
    } else if (value && typeof value === 'object') {
      if (value.plan && typeof value.plan === 'object') plans.push(value.plan);
      else Object.values(value).forEach((v) => walk(v, depth + 1));
    }
  };
  walk(content);
  const plan = plans[0];
  if (!plan) return { status: 'unparsed' };
  if (plan.status !== 'ok') return { status: 'unavailable' };
  const windows = Array.isArray(plan.windows) ? plan.windows : [];
  const weekly =
    windows.find((w) => /^weekly/i.test(w?.label ?? '') && /all models/i.test(w.label)) ??
    windows.find((w) => /^weekly/i.test(w?.label ?? ''));
  const resetAt = time(weekly?.resetsAt);
  if (typeof weekly?.percentUsed !== 'number' || Number.isNaN(resetAt)) return { status: 'unparsed' };
  const left = Math.min(100, Math.max(0, Math.round(100 - weekly.percentUsed)));
  return { status: 'ok', left, resetAt: new Date(resetAt).toISOString() };
}

/**
 * 세션 기록(JSONL) 끝부분에서 가장 최근에 사용량 도구를 부른 결과
 * - pending: 불렀는데 결과가 아직 없다(같은 메시지에서 글 올리기와 같이 불렀을 때)
 * - unparsed: 결과를 못 읽었다(도구 오류, 기록 모양이 바뀜). 막지 않는다
 * @returns {null | { status: 'ok', left: number, resetAt: string, at: string } | { status: 'unavailable' | 'unparsed' | 'pending', at: string }}
 */
export function latestReading(transcript, now = new Date()) {
  const calls = new Map();
  let latest = null;
  let rawAt = null;
  const nowIso = now.toISOString();
  for (const line of transcript.split('\n')) {
    const raw = line.includes(`"name":"${USAGE_TOOL}"`);
    if (!raw && !(line.includes('"tool_result"') && line.includes('percentUsed'))) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      if (raw) rawAt = nowIso;
      continue;
    }
    const at = Number.isNaN(time(entry?.timestamp)) ? nowIso : entry.timestamp;
    const content = Array.isArray(entry?.message?.content) ? entry.message.content : [];
    let known = false;
    for (const block of content) {
      if (block?.type === 'tool_use' && block.name === USAGE_TOOL) {
        calls.set(block.id, at);
        latest = { status: 'pending', at };
        known = true;
      } else if (block?.type === 'tool_result' && calls.has(block.tool_use_id)) {
        latest = { ...readingFromResult(block.content), at };
      }
    }
    // 도구 이름이 있는데 위 모양(tool_use)으로 읽지 못한 줄만 따로 적는다. 아는 모양의 줄은 시각을 비교하지 않는다
    if (raw && !known) rawAt = at;
  }
  // 도구 이름은 있는데 위 모양으로 못 찾았으면(앱 업데이트로 기록 모양이 바뀜) 막지 않는다
  if (rawAt && (!latest || time(rawAt) > time(latest.at))) return { status: 'unparsed', at: rawAt };
  if (latest?.status === 'pending' && now.getTime() - time(latest.at) > PENDING_MS) return { ...latest, status: 'unparsed' };
  return latest;
}

/** 세션 기록 파일의 끝부분(첫 줄은 잘렸을 수 있어서 뺀다) */
export function readTail(file, bytes = TAIL_BYTES) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);
    const text = buffer.toString('utf8');
    return start > 0 ? text.slice(text.indexOf('\n') + 1) : text;
  } finally {
    fs.closeSync(fd);
  }
}

/** 글 끝에 넣을 줄 */
export function markerLine(reading) {
  return `<!-- weekly-usage: left=${reading.left} reset=${reading.resetAt} -->`;
}

const ALLOW = { ok: true };
const deny = (reason) => ({ ok: false, reason });

const NEED_READ = [
  'GitHub에 글을 올리기 전에 주간 사용량을 먼저 읽어야 해요(팀 규칙, CLAUDE.md "GitHub에서 놓치지 않기"의 주간 사용량).',
  `1. 사용량 도구 ${USAGE_TOOL}를 따로 불러 주세요. 도구 목록에 없으면 ToolSearch로 "select:${USAGE_TOOL}"를 먼저 불러요.`,
  '2. "Weekly · all models"의 100 − percentUsed를 left로, resetsAt을 reset으로 해서 글 맨 끝에 <!-- weekly-usage: left=남은% reset=초기화시각 --> 줄을 넣고 다시 올려 주세요.',
  '읽은 값은 30분 동안 써요. 30분이 지나면 다시 읽어요.',
].join('\n');
const PENDING = `사용량 도구(${USAGE_TOOL}) 결과를 받은 다음에 글을 따로 올려 주세요. 같은 메시지에서 같이 부르면 읽은 값을 확인할 수 없어요.`;
const missing = (line) => `글 맨 끝에 주간 사용량 표시가 없어요. 이 줄을 코드 칸 밖, 글 맨 끝에 그대로 넣고 다시 올려 주세요:\n${line}`;
const mismatch = (line) =>
  `글의 주간 사용량 표시가 이 세션에서 최근에 읽은 값과 달라요. 앞에서 읽은 값을 다시 쓰지 말고, 표시를 이 줄로 바꿔 다시 올려 주세요:\n${line}`;
const unreadable = (file, line) =>
  `본문 파일(${file})을 읽지 못했어요. 파일을 먼저 만든 뒤 절대 경로로 올리거나, 본문 맨 끝에 이 줄을 넣어 주세요:\n${line}`;

const sameUsage = (usage, reading) =>
  Math.abs(usage.left - reading.left) <= 1 && Math.abs(time(usage.resetAt) - time(reading.resetAt)) <= RESET_SLACK_MS;

/**
 * 올려도 되는지. 명령에 표시가 있으면 그것을, 없으면 본문 파일마다 표시를 본다
 * @param {{ command: string, reading: ReturnType<typeof latestReading>, files: { file: string, text: string | null }[], now: Date }} input
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function evaluate({ command, reading, files, now }) {
  if (!reading || !(now.getTime() - time(reading.at) <= FRESH_MS)) return deny(NEED_READ);
  if (reading.status === 'pending') return deny(PENDING);
  if (reading.status !== 'ok') return ALLOW;
  const line = markerLine(reading);
  const inCommand = parseWeeklyUsage(command);
  if (inCommand) return sameUsage(inCommand, reading) ? ALLOW : deny(mismatch(line));
  if (files.length === 0) return deny(missing(line));
  for (const { file, text } of files) {
    if (text === null) return deny(unreadable(file, line));
    const usage = parseWeeklyUsage(text);
    if (!usage) return deny(missing(line));
    if (!sameUsage(usage, reading)) return deny(mismatch(line));
  }
  return ALLOW;
}

/**
 * 훅 입력(JSON)으로 판단한다. 막을 때만 이유를 돌려준다
 * @param {any} input
 * @param {{ env?: Record<string, string | undefined>, now?: Date }} [options]
 */
export function runHook(input, { env = process.env, now = new Date() } = {}) {
  if (!isDesktopApp(env)) return ALLOW;
  const command = input?.tool_input?.command;
  if (typeof command !== 'string' || !isGithubPost(command)) return ALLOW;
  let reading;
  try {
    reading = latestReading(readTail(input.transcript_path), now);
  } catch {
    // 세션 기록을 못 읽으면 확인할 방법이 없어서 막지 않는다
    return ALLOW;
  }
  const cwd = typeof input.cwd === 'string' ? input.cwd : process.cwd();
  const files = bodyFiles(command).map((file) => ({ file, text: readBodyFile(file, cwd, command) }));
  return evaluate({ command, reading, files, now });
}

function main() {
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return;
  }
  const result = runHook(input);
  if (!result.ok) {
    process.stderr.write(`${result.reason}\n`);
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch {
    // 훅의 버그로 작업이 멈추지 않게 한다(테스트가 동작을 지킨다)
  }
}
