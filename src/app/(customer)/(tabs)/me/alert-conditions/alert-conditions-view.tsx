'use client';

import { useId, useLayoutEffect, useState } from 'react';
import { Check, Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/state';
import { maintenanceMessageOf } from '@/lib/maintenance-message';

import { ConsentResult, useOptionalConsent } from '../consent-switch';
import { removeAlertCondition, saveAlertCondition } from './actions';
import { AlertConditionEditor } from './alert-condition-editor';
import {
  ALERT_CONDITIONS_EMPTY_HELP,
  ALERT_CONDITIONS_EMPTY_TITLE,
  ALERT_CONDITIONS_INTRO,
  ALERT_CONDITIONS_NEEDS_CONSENT,
  alertConditionsFullText,
  alertConditionTags,
  EMPTY_ALERT_CONDITION,
  keepEditTarget,
  withCondition,
  type AlertConditionEditTarget,
  type AlertConditionValues,
} from './alert-condition-rules';
import { NightAlertSwitch } from './night-alert-switch';

/** 저장된 조건 하나(서버 함수가 준 값) */
export type SavedAlertCondition = AlertConditionValues & { id: string };

const SAVE_FAILED = '조건을 저장하지 못했어요. 잠시 후 다시 시도해 주세요';
const DELETE_FAILED = '조건을 지우지 못했어요. 잠시 후 다시 시도해 주세요';
/** 고치거나 지우려는 조건이 없을 때(CONDITION_NOT_FOUND). 새로 읽은 목록에서 그 줄이 빠지므로 이유를 목록 아래에 보여 준다 */
const ALREADY_DELETED = '다른 탭이나 기기에서 이미 지운 조건이에요';

/** 조건 하나의 꼬리표와 [고치기]·[지우기] */
function ConditionItem({
  condition,
  disabled,
  deleting,
  onEdit,
  onDelete,
}: {
  condition: SavedAlertCondition;
  disabled: boolean;
  deleting: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="flex items-start justify-between gap-3 rounded-2xl border bg-card p-4">
      <ul className="flex flex-wrap gap-1.5">
        {alertConditionTags(condition).map((tag, index) => (
          <li key={index} className="rounded-full bg-muted px-2.5 py-1 text-sm">
            {tag}
          </li>
        ))}
      </ul>
      <div className="-my-1 flex shrink-0">
        <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={onEdit}>
          고치기
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          disabled={disabled}
          onClick={onDelete}
        >
          {deleting ? '지우는 중…' : '지우기'}
        </Button>
      </div>
    </li>
  );
}

/**
 * 조건 알림 설정(C-604, #721). 내 조건 목록과 만들기·고치기·지우기(강규민 연결 26, #750).
 * 고르기 칸은 한 번에 하나만 연다. 지우기는 다시 묻지 않고 바로 지운다(다시 만들기 쉬워서, 12/5 정찬형).
 * 조건 알림은 관심 동네·팔로우한 샵 알림 동의(interest_alert)를 같이 써서, 꺼져 있으면 위에서 동의를 받는다(#750).
 * 동의가 없어도 조건은 저장할 수 있다(알림만 가지 않는다). 맨 아래 밤에도 받기는 야간 알림 수신 동의(7-1)다
 */
export function AlertConditionsView({
  initialConditions,
  maxCount,
  interestAlertAgreed,
  nightAlertAgreed,
}: {
  initialConditions: SavedAlertCondition[];
  maxCount: number;
  interestAlertAgreed: boolean;
  nightAlertAgreed: boolean;
}) {
  const listTitleId = useId();
  const consent = useOptionalConsent('interest_alert', interestAlertAgreed);
  const [conditions, setConditions] = useState(initialConditions);
  const [editing, setEditing] = useState<AlertConditionEditTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  /** 목록 아래에 보여 줄 이유(지우지 못함, 이미 지운 조건) */
  const [listError, setListError] = useState<string | null>(null);
  /** 방금 한 일(저장·지우기). 읽어 주는 프로그램에도 알린다 */
  const [done, setDone] = useState<string | null>(null);
  // 지난번 저장·지우기 안내는 화면을 떠날 때 지운다(Activity). 고르던 칸은 그대로 둔다
  useLayoutEffect(
    () => () => {
      setSaveError(null);
      setListError(null);
      setDone(null);
    },
    [],
  );
  // 화면을 떠났다 와도 예전 상태가 남으므로(Activity) 서버 값이 바뀌었으면 맞춘다
  const [server, setServer] = useState(initialConditions);
  if (server !== initialConditions) {
    setServer(initialConditions);
    setConditions(initialConditions);
    setEditing(keepEditTarget(editing, initialConditions));
  }

  const busy = saving || deletingId !== null;
  const full = conditions.length >= maxCount;

  function open(target: AlertConditionEditTarget) {
    setEditing(target);
    setSaveError(null);
    setListError(null);
    setDone(null);
  }

  async function save(target: AlertConditionEditTarget, values: AlertConditionValues) {
    setSaving(true);
    setSaveError(null);
    try {
      const result = await saveAlertCondition(target.kind === 'new' ? null : target.id, values);
      if (!result.ok) {
        if (result.error.code === 'CONDITION_NOT_FOUND') {
          setEditing(null);
          setListError(ALREADY_DELETED);
        } else {
          setSaveError(result.error.message);
        }
        return;
      }
      const saved = result.data;
      setConditions((list) => withCondition(list, saved));
      setEditing(null);
      setDone('조건을 저장했어요');
    } catch (caught) {
      setSaveError(maintenanceMessageOf(caught) ?? SAVE_FAILED);
    } finally {
      setSaving(false);
    }
  }

  async function remove(conditionId: string) {
    setDeletingId(conditionId);
    setListError(null);
    setDone(null);
    try {
      const result = await removeAlertCondition(conditionId);
      if (!result.ok) {
        setListError(
          result.error.code === 'CONDITION_NOT_FOUND' ? ALREADY_DELETED : result.error.message,
        );
        return;
      }
      setConditions((list) => list.filter((condition) => condition.id !== conditionId));
      setDone('조건을 지웠어요');
    } catch (caught) {
      setListError(maintenanceMessageOf(caught) ?? DELETE_FAILED);
    } finally {
      setDeletingId(null);
    }
  }

  const editor = (target: AlertConditionEditTarget, initial: AlertConditionValues) => (
    <AlertConditionEditor
      key={target.kind === 'new' ? 'new' : target.id}
      title={target.kind === 'new' ? '새 조건' : '조건 고치기'}
      initial={initial}
      pending={saving}
      error={saveError}
      onSave={(values) => save(target, values)}
      onCancel={() => {
        setEditing(null);
        setSaveError(null);
      }}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">{ALERT_CONDITIONS_INTRO}</p>

      {consent.agreed ? null : (
        <div className="flex flex-col items-start gap-2 rounded-xl border bg-card p-3 text-sm">
          <p>{ALERT_CONDITIONS_NEEDS_CONSENT}</p>
          <Button
            type="button"
            size="sm"
            className="max-md:h-10"
            disabled={consent.pending}
            onClick={() => consent.change(true)}
          >
            {consent.pending ? '처리하는 중…' : '동의하고 알림 받기'}
          </Button>
        </div>
      )}
      <ConsentResult message={consent.message} />

      <section className="flex flex-col gap-2.5" aria-labelledby={listTitleId}>
        <div className="flex items-baseline justify-between gap-3">
          <h2 id={listTitleId} className="font-semibold">
            내 조건
          </h2>
          <span className="text-xs text-muted-foreground">
            {conditions.length}/{maxCount}
          </span>
        </div>
        {conditions.length === 0 && editing === null ? (
          <div className="rounded-2xl border bg-card">
            <EmptyState
              title={ALERT_CONDITIONS_EMPTY_TITLE}
              description={ALERT_CONDITIONS_EMPTY_HELP}
              className="py-8"
            />
          </div>
        ) : null}
        {conditions.length > 0 ? (
          <ul className="flex flex-col gap-2.5">
            {conditions.map((condition) =>
              editing?.kind === 'edit' && editing.id === condition.id ? (
                <li key={condition.id}>{editor(editing, condition)}</li>
              ) : (
                <ConditionItem
                  key={condition.id}
                  condition={condition}
                  disabled={busy || editing !== null}
                  deleting={deletingId === condition.id}
                  onEdit={() => open({ kind: 'edit', id: condition.id })}
                  onDelete={() => remove(condition.id)}
                />
              ),
            )}
          </ul>
        ) : null}
        {listError ? (
          <p role="alert" className="text-sm text-destructive">
            {listError}
          </p>
        ) : null}
        {editing?.kind === 'new' ? (
          editor(editing, EMPTY_ALERT_CONDITION)
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              className="h-11 gap-1"
              disabled={full || busy || editing !== null}
              onClick={() => open({ kind: 'new' })}
            >
              <Plus className="size-4" aria-hidden />
              조건 더하기
            </Button>
            {full ? (
              <p className="text-xs text-muted-foreground">{alertConditionsFullText(maxCount)}</p>
            ) : null}
          </>
        )}
        <p aria-live="polite" className="text-xs">
          {done ? (
            <span className="flex items-center gap-1 text-primary">
              <Check className="size-3.5" aria-hidden />
              {done}
            </span>
          ) : null}
        </p>
      </section>

      <NightAlertSwitch initialAgreed={nightAlertAgreed} />
    </div>
  );
}
