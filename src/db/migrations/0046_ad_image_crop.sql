-- 광고 그림의 보이는 영역 고르기(A-110, #1078 12/25 nnoinn 승인).
-- ads.image_source_path: 원래 그림의 경로(ad-images 버킷 안). ads.image_crop: 고른 영역 { x, y, width, height }(퍼센트 0~100).
-- 둘은 같이 비거나 같이 찬다. 이미 있는 광고는 비워 둔다. 비울 수 있는 칸만 더해서 점검 없이 적용한다.
ALTER TABLE "ads" ADD COLUMN "image_source_path" text;--> statement-breakpoint
ALTER TABLE "ads" ADD COLUMN "image_crop" jsonb;--> statement-breakpoint
ALTER TABLE "ads" ADD CONSTRAINT "ads_image_source_check" CHECK (("ads"."image_source_path" is null) = ("ads"."image_crop" is null));