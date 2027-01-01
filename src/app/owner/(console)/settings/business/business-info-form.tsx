'use client';

// 매장 설정 > 사업자 정보 (O7 ②, S-101·S-102, #23 D3·D19).
// 승인 대기·반려면 고칠 수 있고, 반려면 [고쳐서 다시 신청하기]로 승인 대기로 돌린다. 승인 뒤에는 읽기 전용이다.
// 서버 값으로 시작하는 폼이라, 받은 값이 바뀌면(저장 뒤, 떠났다 돌아왔을 때) 입력 칸도 그 값으로 맞춘다(기술 가이드 2장 ②).
// key로 새로 시작하면 "저장했어요" 문구까지 사라져서 이 방법을 쓴다.

import { useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { cn } from 'cn';
import { ExternalLink, FileUp } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DigitInput } from '@/components/ui/digit-input';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useRefresh } from '@/components/ui/use-refresh';
import { BUSINESS_NUMBER_INPUT, formatBusinessNumber } from '@/lib/business-number';
import { getBusinessDocUrl } from '@/server/storage/upload';

import {
  BUSINESS_DOC_PHOTO_TIP,
  REVIEW_RESULT_NOTICE,
  type BusinessInput,
  validateBusinessInput,
} from '../../../business-fields';
import { FieldError, fieldA11y, FormField } from '../../../form-field';
import { BUSINESS_DOC_ACCEPT, uploadBusinessDoc } from '../../../join/business-doc';
import { DOC_NOT_MASKED_CODE, HometaxCertLink } from '../../../join/hometax-cert-link';
import { RESULT_UNKNOWN_MESSAGE } from '../../../result-unknown';
import { businessSaved } from '../lost-save';
import { type BusinessFieldErrors, saveBusinessInfo } from './actions';
import type { BusinessInfo } from './business-info-store';
import { type SaveStatus, saveErrorStatus, stateChangedStatus, toSaveInput } from './save-status';

type Field = keyof BusinessInput;

const FIELDS: { field: Exclude<Field, 'businessDocPath' | 'openedOn'>; label: string }[] = [
  { field: 'businessName', label: '상호' },
  { field: 'representativeName', label: '대표자명' },
  { field: 'businessRegistrationNumber', label: '사업자등록번호' },
];

/** 입점 승인 뒤에는 읽기 전용, 승인 대기·반려면 입력 칸을 보여준다 */
export function BusinessInfoForm({
  shopId,
  today,
  initial,
}: {
  shopId: string;
  today: string;
  initial: BusinessInfo;
}) {
  if (initial.status === 'approved') return <BusinessInfoReadOnly shopId={shopId} info={initial} />;
  return <BusinessInfoEditor shopId={shopId} today={today} initial={initial} />;
}

/** 승인 대기·반려일 때의 입력 칸. 반려면 저장과 함께 다시 신청한다 */
function BusinessInfoEditor({
  shopId,
  today,
  initial,
}: {
  shopId: string;
  today: string;
  initial: BusinessInfo;
}) {
  const rejected = initial.status === 'rejected';
  const [form, setForm] = useState<BusinessInput>(() => toInput(initial));
  const [errors, setErrors] = useState<BusinessFieldErrors>({});
  const [status, setStatus] = useState<SaveStatus | null>(null);
  // 등록증의 주민등록번호 뒷자리를 가리지 못해 저장하지 못했는지. 오류 아래에 [홈택스에서 발급하기]를 둔다(A-115)
  const [docNotMasked, setDocNotMasked] = useState(false);
  // 새로 올린 등록증 파일 이름과 올리는 중인지(올리기 전에는 저장된 파일을 보여준다)
  const [doc, setDoc] = useState<{ name: string; uploading: boolean } | null>(null);
  // 답을 받지 못한 저장. 새로 읽은 값이 이 값이면 저장된 것이다(lost-save.ts)
  const [lost, setLost] = useState<{ input: BusinessInput; savedText: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const docInput = useRef<HTMLInputElement>(null);
  const refresh = useRefresh();

  // 받은 값이 바뀌었으면 입력 칸도 맞춘다(그리는 중에 이전 값과 비교, 기술 가이드 2장 ②)
  const [received, setReceived] = useState(() => JSON.stringify(initial));
  const current = JSON.stringify(initial);
  if (current !== received) {
    setReceived(current);
    setForm(toInput(initial));
    setDoc(null);
    setErrors({});
    // 결과를 받지 못한 저장이 됐으면 저장한 문구로 바꾸고, 다른 까닭으로 값이 바뀌었으면 다시 누르라는 안내를 지운다
    if (lost) {
      setStatus(
        businessSaved(lost.input, initial) ? { kind: 'saved', text: lost.savedText } : null,
      );
      setLost(null);
    }
  }

  /** 칸 하나를 바꾼다. 그 칸 오류와 지난 저장 결과 문구는 지금 입력과 헷갈리지 않게 지운다 */
  function update(field: Field, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    setStatus(null);
  }

  /**
   * 새 등록증을 고르면 바로 올린다. 올린 경로는 [저장]을 눌러야 샵에 들어간다.
   * 실패하거나 연결이 끊기면 경로를 그대로 둬서 저장돼 있던 등록증이 남는다
   */
  async function chooseDoc(file: File | undefined) {
    if (!file) return;
    setDoc({ name: file.name, uploading: true });
    setStatus(null);
    // 새 파일을 고르면 지난 등록증의 [홈택스에서 발급하기]는 지운다. 이 파일의 오류는 까닭이 다를 수 있다
    setDocNotMasked(false);
    let result;
    try {
      result = await uploadBusinessDoc(file, shopId);
    } catch {
      result = { ok: false as const, message: RESULT_UNKNOWN_MESSAGE };
    }
    if (result.ok) {
      update('businessDocPath', result.path);
      setDoc({ name: file.name, uploading: false });
    } else {
      setDoc(null);
      setErrors((prev) => ({ ...prev, businessDocPath: result.message }));
    }
  }

  /** 화면에서 먼저 검사하고 저장한다. 서버도 같은 규칙으로 다시 검사해서 칸별 오류를 돌려준다 */
  function save() {
    setStatus(null);
    const checked = validateBusinessInput(form, today);
    if (!checked.ok) {
      setErrors(checked.fieldErrors);
      setStatus({ kind: 'error', text: '입력한 내용을 다시 확인해 주세요' });
      return;
    }
    setErrors({});
    // 반려였으면 저장한 뒤 서버 값이 승인 대기로 바뀌어 반려 안내가 사라진다
    const savedText = rejected ? '다시 신청했어요. 운영팀이 다시 확인해요' : '저장했어요';
    startTransition(async () => {
      // 등록증은 새로 올렸을 때만 경로를 보낸다(#897)
      let result;
      try {
        result = await saveBusinessInfo(shopId, toSaveInput(form, initial.businessDocPath), {
          resubmit: rejected,
        });
      } catch {
        setStatus({ kind: 'error', text: RESULT_UNKNOWN_MESSAGE });
        // 이미 저장됐을 수 있어서 화면을 새로 읽어 지금 상태를 보여준다. 다시 신청됐으면 또 신청할 수 없고, 새 등록증은
        // 가린 파일로 바꾼 뒤 지워서 그대로 다시 누르면 '등록증 파일을 열 수 없어요'로 막힌다
        setLost({ input: checked.data, savedText });
        await refresh();
        return;
      }
      setLost(null);
      if (result.ok) {
        setStatus({ kind: 'saved', text: savedText });
        return;
      }
      const changed = stateChangedStatus(result.error);
      if (changed) {
        // 다른 창에서 다시 신청했거나 그사이 승인됐다. 화면을 새로 읽어 지금 상태와 저장된 값을 보여준다
        setStatus(changed);
        await refresh();
        return;
      }
      setErrors(result.error.fieldErrors ?? {});
      const notMasked = result.error.code === DOC_NOT_MASKED_CODE;
      setDocNotMasked(notMasked);
      if (notMasked) {
        // 가리지 못한 파일은 서버가 지웠다. 등록증 칸은 저장돼 있던 등록증으로 돌린다
        setForm((prev) => ({ ...prev, businessDocPath: initial.businessDocPath }));
        setDoc(null);
      }
      setStatus(saveErrorStatus(result.error));
    });
  }

  const fieldProps = (field: Field) => fieldA11y(field, errors[field]);
  const busy = pending || doc?.uploading === true;

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      {rejected ? (
        <div
          role="alert"
          className="flex flex-col gap-1 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
        >
          <p className="font-semibold text-destructive">입점 신청이 반려됐어요</p>
          <p className="whitespace-pre-line">사유: {initial.rejectionReason ?? '-'}</p>
          <p className="text-muted-foreground">
            사유에 맞게 고친 뒤 [고쳐서 다시 신청하기]를 누르면 다시 승인 대기로 바뀌어요.
          </p>
          {/* 업종·주소 때문에 반려되면 이 화면에는 고칠 칸이 없다 */}
          <p className="text-muted-foreground">
            업종·주소·전화번호는{' '}
            <Link href="/owner/settings/shop" className="font-medium text-foreground underline">
              샵 정보
            </Link>
            에서 고친 뒤 여기로 돌아와 다시 신청해 주세요.
          </p>
        </div>
      ) : (
        <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          승인 대기 중이에요. 승인 전까지는 사업자 정보를 고칠 수 있어요. 승인 뒤에는 고칠 수
          없어요.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>사업자 정보</CardTitle>
          <p className="text-sm text-muted-foreground">사업자등록증과 같게 입력해 주세요.</p>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4">
          {FIELDS.map(({ field, label }) => (
            <FormField key={field} label={label} id={field} error={errors[field]}>
              {/* 사업자등록번호는 숫자만 쳐도 123-45-67890 모양으로(#205) */}
              {field === 'businessRegistrationNumber' ? (
                <DigitInput
                  {...fieldProps(field)}
                  rule={BUSINESS_NUMBER_INPUT}
                  placeholder="123-45-67890"
                  value={form[field]}
                  onValueChange={(value) => update(field, value)}
                />
              ) : (
                <Input
                  {...fieldProps(field)}
                  value={form[field]}
                  onChange={(event) => update(field, event.target.value)}
                />
              )}
            </FormField>
          ))}
          <FormField label="개업일자" id="openedOn" error={errors.openedOn}>
            <Input
              {...fieldProps('openedOn')}
              type="date"
              max={today}
              value={form.openedOn}
              onChange={(event) => update('openedOn', event.target.value)}
            />
          </FormField>
          <div className="col-span-2 flex flex-col gap-2">
            <Label htmlFor="businessDocPath">사업자등록증</Label>
            <input
              ref={docInput}
              type="file"
              accept={BUSINESS_DOC_ACCEPT}
              className="hidden"
              onChange={(event) => {
                void chooseDoc(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <div className="flex items-center gap-3">
              {doc ? null : <ViewDocButton shopId={shopId} />}
              <Button
                {...fieldProps('businessDocPath')}
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => docInput.current?.click()}
              >
                <FileUp aria-hidden />
                다시 올리기
              </Button>
              {doc ? (
                <span className="text-sm text-muted-foreground" aria-live="polite">
                  {doc.uploading
                    ? `${doc.name} 올리는 중…`
                    : `${doc.name} 올렸어요. 저장해야 바뀌어요`}
                </span>
              ) : null}
            </div>
            <FieldError id="businessDocPath" error={errors.businessDocPath} />
            {docNotMasked && errors.businessDocPath ? <HometaxCertLink /> : null}
            <p className="text-xs text-muted-foreground">{BUSINESS_DOC_PHOTO_TIP}</p>
          </div>

          {/* 카드 하나만 저장하는 화면이라 [저장]을 카드 안 오른쪽 아래에 둔다(정산 계좌·외부 링크와 같게) */}
          <div className="col-span-2 flex items-center justify-end gap-3">
            {status ? (
              <span
                role={status.kind === 'error' ? 'alert' : 'status'}
                className={cn(
                  'text-sm',
                  status.kind === 'error' ? 'text-destructive' : 'text-muted-foreground',
                  status.srOnly && 'sr-only',
                )}
              >
                {status.text}
              </span>
            ) : null}
            {rejected && (!status || status.srOnly) ? (
              // 반려 뒤 다시 신청해도 가입 때처럼 심사하고 결과는 알림으로 간다(A-115 ②). AI가 본다는 말은 두지 않는다(12/15)
              <span className="text-sm text-muted-foreground">{REVIEW_RESULT_NOTICE}</span>
            ) : null}
            <Button type="submit" size="lg" disabled={busy}>
              {pending ? '저장 중…' : rejected ? '고쳐서 다시 신청하기' : '저장'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}

/** 승인 뒤: 읽기 전용(D19). 변경은 카카오톡 채널로 문의하면 운영자가 바꾼다(W18) */
function BusinessInfoReadOnly({ shopId, info }: { shopId: string; info: BusinessInfo }) {
  const rows: [string, string][] = [
    ['상호', info.businessName],
    ['대표자명', info.representativeName],
    ['사업자등록번호', formatBusinessNumber(info.businessRegistrationNumber)],
    ['개업일자', info.openedOn],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>사업자 정보</CardTitle>
        <p className="text-sm text-muted-foreground">
          입점 승인 뒤에는 사업자 정보를 고칠 수 없어요. 변경은 투리 카카오톡 채널로 문의해 주세요.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div>
          <ViewDocButton shopId={shopId} />
        </div>
      </CardContent>
    </Card>
  );
}

/** 저장된 등록증을 새 탭에서 연다(비공개 파일이라 잠깐 열리는 주소를 받아 연다) */
function ViewDocButton({ shopId }: { shopId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={() => {
          setError(null);
          // 팝업 차단을 피하려고 누르는 순간 창을 먼저 열고 주소를 받으면 옮긴다
          const opened = window.open('', '_blank');
          startTransition(async () => {
            let result;
            try {
              result = await getBusinessDocUrl(shopId);
            } catch {
              opened?.close();
              setError(RESULT_UNKNOWN_MESSAGE);
              return;
            }
            if (result.ok && opened) {
              opened.location.href = result.data.url;
              return;
            }
            opened?.close();
            setError(
              result.ok ? '새 창을 열 수 없어요. 팝업 차단을 확인해 주세요' : result.error.message,
            );
          });
        }}
      >
        <ExternalLink aria-hidden />
        등록증 보기
      </Button>
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </div>
  );
}

/** 저장된 값 → 입력 칸 값 */
function toInput(info: BusinessInfo): BusinessInput {
  return {
    businessName: info.businessName,
    representativeName: info.representativeName,
    businessRegistrationNumber: formatBusinessNumber(info.businessRegistrationNumber),
    openedOn: info.openedOn,
    businessDocPath: info.businessDocPath,
  };
}
