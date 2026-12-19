ALTER TABLE "segments" ADD COLUMN "speaker_idx" smallint;--> statement-breakpoint
-- Before voices were told apart, everything the other people said was one voice.
UPDATE "segments" SET "speaker_idx" = 0 WHERE "speaker" = 'others';
