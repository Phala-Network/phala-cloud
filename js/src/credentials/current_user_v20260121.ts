import { z } from "zod";

/**
 * Current user schema for API version 2026-01-21 (three-layer structure)
 */

export const FeatureFlagSchema = z
  .object({
    name: z.string(),
    enabled: z.boolean().default(true),
    options: z.array(z.string()).nullable().optional(),
    reason: z.string().nullable().optional(),
    action_text: z.string().nullable().optional(),
    action_url: z.string().nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .passthrough();

export type FeatureFlag = z.infer<typeof FeatureFlagSchema>;

export const UserInfoSchema = z
  .object({
    id: z.string().optional(),
    username: z.string(),
    email: z.string(),
    role: z.enum(["admin", "user"]),
    avatar: z.string(),
    email_verified: z.boolean(),
    totp_enabled: z.boolean(),
    has_backup_codes: z.boolean(),
    flag_has_password: z.boolean(),
  })
  .passthrough();

export type UserInfo = z.infer<typeof UserInfoSchema>;

export const WorkspaceInfoSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    slug: z.string().nullable(),
    tier: z.string(),
    role: z.string(),
    avatar: z.string().nullable().optional(),
  })
  .passthrough();

export type WorkspaceInfo = z.infer<typeof WorkspaceInfoSchema>;

/**
 * Money in the current workspace.
 * - `balance`: the workspace Balance. It pays for CVMs, GPU instances, and Private AI.
 * - `granted_balance`: Gifted credits. They pay for CVMs and GPU instances only, before Balance.
 * - `is_post_paid`: CVM usage beyond Balance is charged to the card instead of stopping the CVMs.
 * - `outstanding_amount`: what the workspace owes, if anything.
 */
export const CreditsInfoSchema = z
  .object({
    balance: z.string().or(z.number()),
    granted_balance: z.string().or(z.number()),
    is_post_paid: z.boolean(),
    outstanding_amount: z.string().or(z.number()).nullable(),
  })
  .passthrough();

export type CreditsInfo = z.infer<typeof CreditsInfoSchema>;

export const CurrentUserV20260121Schema = z
  .object({
    user: UserInfoSchema,
    workspace: WorkspaceInfoSchema,
    credits: CreditsInfoSchema.nullish(),
    features: z.array(FeatureFlagSchema).optional(),
  })
  .passthrough();

export type CurrentUserV20260121 = z.infer<typeof CurrentUserV20260121Schema>;

// Identity responses no longer include billing information from 2027-01-25.
export const CurrentUserV20270125Schema = CurrentUserV20260121Schema.omit({ credits: true });
export type CurrentUserV20270125 = z.infer<typeof CurrentUserV20270125Schema>;
