-- Rollback of 0000_init.sql. Children first, then parents, then enum types.
DROP TABLE "words";--> statement-breakpoint
DROP TABLE "error_stats";--> statement-breakpoint
DROP TABLE "exercises";--> statement-breakpoint
DROP TABLE "improvements";--> statement-breakpoint
DROP TABLE "summaries";--> statement-breakpoint
DROP TABLE "translations";--> statement-breakpoint
DROP TABLE "hints";--> statement-breakpoint
DROP TABLE "segments";--> statement-breakpoint
DROP TABLE "meetings";--> statement-breakpoint
DROP TABLE "users";--> statement-breakpoint
DROP TABLE "companies";--> statement-breakpoint
DROP TYPE "public"."translation_direction";--> statement-breakpoint
DROP TYPE "public"."speaker";--> statement-breakpoint
DROP TYPE "public"."meeting_status";--> statement-breakpoint
DROP TYPE "public"."lang";--> statement-breakpoint
DROP TYPE "public"."improvement_dimension";--> statement-breakpoint
DROP TYPE "public"."hint_trigger";--> statement-breakpoint
DROP TYPE "public"."exercise_type";
