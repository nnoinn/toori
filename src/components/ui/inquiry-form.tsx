'use client';

// 문의 쓰기 창 (C-109 고객·S-413 원장님, 연결 31 #719). 고객·원장님 화면이 같이 쓰는 공통 부품.
// 유형(넘겨받은 목록에서 하나), 내용(앞뒤 빈칸을 빼고 1~2,000자), 사진(선택, 3장까지), 관련 예약(있으면 [빼기]로 뗄 수 있다)을 받아 보낸다.
// 사진은 고르자마자 줄여서 올리고(uploadInquiryPhoto), [보내기]는 올린 경로만 보낸다(submitInquiry).
// 보내면 그 문의 상세(detailBasePath/{문의 id})로 간다. 로그인이 풀렸거나 계정이 없으면 loginHref·joinHref로 보낸다.
// 쓰기 창을 연 계정 종류(account)를 같이 보낸다. 쓰는 동안 다른 탭에서 계정을 바꿨으면 서버가 보내지 않고
// "계정이 바뀌었어요" 문구를 준다(ACCOUNT_CHANGED, #719).
// 글자 수 상한은 숫자로 보여 주지 않고, 닿으면 입력이 멈추며 그때만 안내한다(#360).

import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { unstable_rethrow, useRouter } from 'next/navigation';
import { ImagePlus, Loader2, X } from 'lucide-react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useLeavableTask } from '@/components/ui/use-leavable-task';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import type { InquiryReservation } from '@/server/inquiries';
import { submitInquiry } from '@/server/inquiries/actions';
import { INQUIRY_ERRORS, INQUIRY_INPUT_MESSAGES } from '@/server/inquiries/errors';
import { INQUIRY_BODY_MAX, INQUIRY_PHOTO_MAX } from '@/server/policy/inquiries';
import { UPLOAD_ALLOWED_TYPES } from '@/server/policy/upload';

import { uploadInquiryPhoto } from './inquiry-photo-upload';
import {
  INQUIRY_BODY_PLACEHOLDER,
  INQUIRY_CATEGORY_LEGEND,
  INQUIRY_PHOTO_HINT,
  INQUIRY_PHOTO_UPLOAD_FAILED,
  INQUIRY_PRIVACY_NOTE,
  INQUIRY_SENT_LINK,
  INQUIRY_SENT_SLOW_MS,
  INQUIRY_SENT_SLOW_TEXT,
  type InquiryCategoryOption,
  inquiryFailureStep,
  inquiryFormProblem,
  inquiryPhotoPick,
  inquiryReservationMissingText,
  inquiryReservationText,
  inquirySubmitLabel,
  reachedInquiryBodyLimit,
} from './inquiry-rules';

const PHOTO_ACCEPT = UPLOAD_ALLOWED_TYPES.join(',');

type Photo =
  | { key: number; status: 'uploading' }
  | { key: number; status: 'ready'; path: string; previewUrl: string };

type InquiryFormProps = {
  /** 쓰기 창을 연 계정 종류. 고객 화면은 'customer', 원장님 화면은 'owner'. 지금 로그인한 계정과 다르면 서버가 보내지 않는다 */
  account: Parameters<typeof submitInquiry>[0]['account'];
  /** 고를 수 있는 유형(보여 줄 순서대로). 고객은 INQUIRY_CATEGORIES.customer, 원장님은 INQUIRY_CATEGORIES.owner */
  categories: readonly InquiryCategoryOption[];
  /** 관련 예약(내 예약 상세의 [문의하기]로 왔을 때). 서버 getInquiryReservation의 결과 */
  reservation?: InquiryReservation | null;
  /** 관련 예약을 붙일 수 없을 때(없는 예약·남의 예약) 창 위에 보여 줄 안내 */
  reservationNotice?: string | null;
  /** 보낸 뒤 갈 상세 주소의 앞부분. 예: '/me/inquiries' → /me/inquiries/{문의 id} */
  detailBasePath: string;
  /** 로그인이 풀렸을 때 갈 곳(이 창으로 돌아올 주소를 붙인 로그인 화면) */
  loginHref: string;
  /** 계정이 없을 때 갈 곳(고객 약관 동의·원장님 가입) */
  joinHref: string;
};

/**
 * 다른 화면으로 갔다 오면 Next.js가 이 창을 쓰던 상태 그대로 다시 보여 준다(Activity).
 * 다른 예약·다른 계정으로 열 때 처음부터 그리도록 쓰는 곳에서 key를 준다
 */
export function InquiryForm({
  account,
  categories,
  reservation: initialReservation = null,
  reservationNotice = null,
  detailBasePath,
  loginHref,
  joinHref,
}: InquiryFormProps) {
  const router = useRouter();
  const bodyId = useId();
  const categoryGroup = useId();
  const photoLabelId = useId();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const nextPhotoKey = useRef(0);

  const [category, setCategory] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [reservation, setReservation] = useState<InquiryReservation | null>(initialReservation);
  const [notice, setNotice] = useState<string | null>(reservationNotice);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [bodyError, setBodyError] = useState<string | null>(null);
  const [photoMessage, setPhotoMessage] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // 보냈고 상세로 가는 중이면 그 상세 주소. 상세가 뜰 때까지 [보내기]를 막아 둔다
  const [sentHref, setSentHref] = useState<string | null>(null);
  const sent = sentHref !== null;
  // 보낸 뒤 INQUIRY_SENT_SLOW_MS가 지나도 상세로 넘어가지 않았는지. 그러면 보낸 문의 링크를 보여 준다(#752 리뷰)
  const [slow, setSlow] = useState(false);
  const { pending, run, move } = useLeavableTask({ keepWaiting: true });

  const uploading = photos.some((photo) => photo.status === 'uploading');
  // 보내는 중이거나 보낸 뒤에는 고칠 수 없게 막는다
  const locked = pending || sent;
  const busy = locked || uploading;

  // 떠났다 돌아오면 지난번 실패 안내는 지운다(입력한 내용과 사진은 그대로 둔다)
  useLayoutEffect(
    () => () => {
      setMessage(null);
      setPhotoMessage(null);
    },
    [],
  );

  // 보낸 뒤 이 화면을 떠나면 빈 창으로 돌려 둔다. 다시 [문의하기]로 오면 새 문의로 시작한다.
  // 보내자마자 비우면 상세가 뜨기 전에 빈 창이 잠깐 보여서, 떠날 때(숨겨질 때) 비운다
  const startOver = useEffectEvent(() => {
    clearPhotos();
    setCategory(null);
    setBody('');
    setReservation(initialReservation);
    setNotice(reservationNotice);
    setSentHref(null);
    setSlow(false);
  });
  useLayoutEffect(() => {
    if (!sent) return;
    return () => startOver();
  }, [sent]);

  // 상세로 넘어가는 이동이 늦거나 멈추면 잠긴 버튼만 남지 않게, 조금 뒤 보낸 문의 링크를 보여 준다
  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSlow(true), INQUIRY_SENT_SLOW_MS);
    return () => clearTimeout(timer);
  }, [sent]);

  async function handlePhotos(files: FileList | null) {
    if (!files || files.length === 0) return;
    const { take, overflow } = inquiryPhotoPick(Array.from(files), photos.length);
    setPhotoMessage(overflow > 0 ? INQUIRY_INPUT_MESSAGES.TOO_MANY_PHOTOS : null);
    const added = take.map((file) => ({ file, key: nextPhotoKey.current++ }));
    setPhotos((current) => [
      ...current,
      ...added.map(({ key }) => ({ key, status: 'uploading' as const })),
    ]);
    await Promise.all(
      added.map(async ({ file, key }) => {
        let failure: string | null = null;
        try {
          const result = await uploadInquiryPhoto(file);
          if (result.ok) {
            const previewUrl = URL.createObjectURL(result.blob);
            setPhotos((current) =>
              current.map((photo) =>
                photo.key === key ? { key, status: 'ready', path: result.path, previewUrl } : photo,
              ),
            );
            return;
          }
          failure = result.message;
        } catch (caught) {
          unstable_rethrow(caught);
          failure = maintenanceMessageOf(caught) ?? INQUIRY_PHOTO_UPLOAD_FAILED;
        }
        setPhotos((current) => current.filter((photo) => photo.key !== key));
        setPhotoMessage(failure);
      }),
    );
  }

  function removePhoto(key: number) {
    setPhotos((current) =>
      current.filter((photo) => {
        if (photo.key !== key) return true;
        if (photo.status === 'ready') URL.revokeObjectURL(photo.previewUrl);
        return false;
      }),
    );
    setPhotoMessage(null);
  }

  function clearPhotos() {
    for (const photo of photos) if (photo.status === 'ready') URL.revokeObjectURL(photo.previewUrl);
    setPhotos([]);
  }

  function handleSubmit() {
    if (busy) return;
    setMessage(null);
    const problem = inquiryFormProblem({ categories, category, body });
    if (problem === 'CATEGORY') {
      setCategoryError(INQUIRY_INPUT_MESSAGES.CATEGORY);
      return;
    }
    if (problem) {
      setBodyError(INQUIRY_INPUT_MESSAGES[problem]);
      bodyRef.current?.focus();
      return;
    }
    const photoPaths = photos.flatMap((photo) => (photo.status === 'ready' ? [photo.path] : []));
    run(async (signal) => {
      try {
        const result = await submitInquiry({
          account,
          category: category ?? '',
          body,
          photoPaths,
          reservationId: reservation?.id ?? null,
        });
        if (result.ok) {
          const href = `${detailBasePath}/${result.data.inquiryId}`;
          setSentHref(href);
          // 답을 기다리다 떠났으면 보던 화면을 옮기지 않는다. 쓰기 창으로 돌아오면 보낸 문의 링크를 바로 보여 준다
          if (signal.aborted) setSlow(true);
          // 쓰기 창으로 뒤로 가지 않게 바꿔 간다
          else move(() => router.replace(href));
          return;
        }
        const step = inquiryFailureStep(result.error.code, result.error.message);
        if (step.kind === 'login' || step.kind === 'join') {
          if (!signal.aborted)
            move(() => router.push(step.kind === 'login' ? loginHref : joinHref));
          return;
        }
        if (step.kind === 'reservation') {
          setReservation(null);
          setNotice(inquiryReservationMissingText(step.message));
          return;
        }
        if (step.kind === 'photos') clearPhotos();
        setMessage(step.message);
      } catch (caught) {
        unstable_rethrow(caught);
        setMessage(maintenanceMessageOf(caught) ?? INQUIRY_ERRORS.SAVE_FAILED);
      }
    });
  }

  return (
    <div className="flex flex-col gap-6">
      {notice ? (
        <p role="status" className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          {notice}
        </p>
      ) : null}

      {reservation ? (
        <section aria-label="관련 예약" className="flex flex-col gap-1.5">
          <h2 className="text-sm font-medium">관련 예약</h2>
          <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
            <p className="min-w-0 text-sm">{inquiryReservationText(reservation)}</p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="shrink-0 text-muted-foreground max-md:h-10"
              disabled={locked}
              onClick={() => setReservation(null)}
            >
              빼기
            </Button>
          </div>
        </section>
      ) : null}

      <fieldset className="flex flex-col gap-2" disabled={locked}>
        <legend className="mb-2 text-sm font-medium">{INQUIRY_CATEGORY_LEGEND}</legend>
        <div className="flex flex-wrap gap-2">
          {categories.map((option) => (
            <label
              key={option.value}
              className={cn(
                'flex cursor-pointer items-center rounded-full border bg-background px-3.5 py-1.5 text-sm transition-colors max-md:min-h-10',
                'has-checked:border-primary has-checked:bg-primary/10 has-checked:font-medium has-checked:text-primary',
                'has-focus-visible:ring-2 has-focus-visible:ring-ring/50',
              )}
            >
              <input
                type="radio"
                name={categoryGroup}
                value={option.value}
                className="sr-only"
                checked={category === option.value}
                onChange={() => {
                  setCategory(option.value);
                  setCategoryError(null);
                }}
              />
              {option.label}
            </label>
          ))}
        </div>
        {categoryError ? (
          <p role="alert" className="text-xs text-destructive">
            {categoryError}
          </p>
        ) : null}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={bodyId}>내용</Label>
        <Textarea
          ref={bodyRef}
          id={bodyId}
          value={body}
          maxLength={INQUIRY_BODY_MAX}
          rows={8}
          placeholder={INQUIRY_BODY_PLACEHOLDER}
          disabled={locked}
          aria-invalid={bodyError ? true : undefined}
          aria-describedby={`${bodyId}-help`}
          onChange={(event) => {
            setBody(event.target.value);
            setBodyError(null);
          }}
        />
        <div id={`${bodyId}-help`} className="flex flex-col gap-0.5 text-xs">
          {bodyError ? (
            <p role="alert" className="text-destructive">
              {bodyError}
            </p>
          ) : reachedInquiryBodyLimit(body) ? (
            <p role="status" className="text-foreground">
              {INQUIRY_INPUT_MESSAGES.BODY_TOO_LONG}
            </p>
          ) : null}
          <p className="text-muted-foreground">{INQUIRY_PRIVACY_NOTE}</p>
        </div>
      </div>

      <div role="group" aria-labelledby={photoLabelId} className="flex flex-col gap-2">
        <p id={photoLabelId} className="text-sm font-medium">
          사진 <span className="font-normal text-muted-foreground">(선택)</span>
        </p>
        <p className="text-xs text-muted-foreground">{INQUIRY_PHOTO_HINT}</p>
        <ul className="flex flex-wrap gap-2" aria-label="붙인 사진">
          {photos.map((photo, index) => (
            <li
              key={photo.key}
              className="relative size-20 overflow-hidden rounded-lg border bg-muted"
            >
              {photo.status === 'ready' ? (
                <>
                  <Image
                    src={photo.previewUrl}
                    alt={`붙인 사진 ${index + 1}`}
                    fill
                    sizes="80px"
                    unoptimized
                    className="object-cover"
                  />
                  <button
                    type="button"
                    className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-foreground/70 text-background disabled:opacity-50"
                    aria-label={`사진 ${index + 1} 빼기`}
                    disabled={locked}
                    onClick={() => removePhoto(photo.key)}
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </>
              ) : (
                <span
                  className="flex size-full items-center justify-center text-muted-foreground"
                  role="status"
                  aria-label="사진 올리는 중"
                >
                  <Loader2 className="size-5 animate-spin" aria-hidden />
                </span>
              )}
            </li>
          ))}
          {photos.length < INQUIRY_PHOTO_MAX ? (
            <li>
              <button
                type="button"
                className="flex size-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50"
                disabled={locked}
                onClick={() => photoInputRef.current?.click()}
              >
                <ImagePlus className="size-5" aria-hidden />
                사진 추가
              </button>
            </li>
          ) : null}
        </ul>
        {/* 파일 고르기 창은 [사진 추가]가 연다 */}
        <input
          ref={photoInputRef}
          type="file"
          accept={PHOTO_ACCEPT}
          multiple
          hidden
          onChange={(event) => {
            void handlePhotos(event.target.files);
            // 같은 파일을 다시 골라도 바뀐 것으로 알게 비운다
            event.target.value = '';
          }}
        />
        {photoMessage ? (
          <p role="alert" className="text-xs text-destructive">
            {photoMessage}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        {message ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
        <Button
          type="button"
          size="lg"
          className="h-12 text-base"
          disabled={busy}
          onClick={handleSubmit}
        >
          {inquirySubmitLabel({ sent, sending: pending, uploading })}
        </Button>
        {slow && sentHref ? (
          <p role="status" className="text-sm text-muted-foreground">
            {INQUIRY_SENT_SLOW_TEXT}{' '}
            <Link
              href={sentHref}
              replace
              className="font-medium text-foreground underline underline-offset-4"
            >
              {INQUIRY_SENT_LINK}
            </Link>
          </p>
        ) : null}
      </div>
    </div>
  );
}
