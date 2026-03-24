/**
 * Zod schemas for runtime validation of common API inputs.
 * Domain-specific schemas (orders, products, etc.) live in their respective consumers.
 */
import { z } from 'zod';
import type { OrderStatus, ProductType, BillingCycle, ContentType } from './types.js';

// ── Reusable Primitives ──

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const orderStatusEnum = z.enum([
  'pending', 'confirmed', 'payment_requested', 'paid',
  'preparing', 'shipped', 'delivered', 'cancelled', 'refunded',
]) satisfies z.ZodType<OrderStatus>;

export const productTypeEnum = z.enum(['physical', 'digital']) satisfies z.ZodType<ProductType>;

export const billingCycleEnum = z.enum([
  'free', 'monthly', 'quarterly', 'yearly', 'weekly', 'one_time',
]) satisfies z.ZodType<BillingCycle>;

export const contentTypeEnum = z.enum([
  'blog', 'newsletter', 'agent', 'general',
]) satisfies z.ZodType<ContentType>;

// ── Common Schemas ──

export const createTenantSchema = z.object({
  name: z.string().min(1).max(200),
  slug: z.string().regex(/^[a-z0-9-]+$/, 'slug must be lowercase alphanumeric with hyphens only').min(1).max(100),
  settings: z.record(z.string(), z.unknown()).optional(),
});

export const updateTenantSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

export const updateSettingSchema = z.object({
  value: z.union([z.string(), z.number(), z.boolean()]),
});
