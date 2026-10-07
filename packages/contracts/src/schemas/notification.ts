import { z } from 'zod';

import { DEVICE_PLATFORMS, NOTIFICATION_TYPES } from '../notifications.js';
import { localeSchema, uuidSchema } from './common.js';

/**
 * Registering a handset for push.
 *
 * There is no `userId`. The token is filed against whoever is holding the
 * session that registered it, which is the only claim the server can check.
 *
 * Re-registering the same token is an upsert rather than a conflict, because the
 * app sends this on every cold start: FCM rotates tokens on its own schedule and
 * an app that only registered once would go quiet without ever knowing.
 */
export const registerDeviceSchema = z.object({
  token: z.string().trim().min(16).max(500),
  platform: z.enum(DEVICE_PLATFORMS),
  locale: localeSchema.default('ar'),
});
export type RegisterDeviceInput = z.infer<typeof registerDeviceSchema>;

export const unregisterDeviceSchema = z.object({
  token: z.string().trim().min(16).max(500),
});
export type UnregisterDeviceInput = z.infer<typeof unregisterDeviceSchema>;

export type NotificationDto = {
  id: string;
  type: string;
  titleAr: string;
  bodyAr: string;
  data: Record<string, string> | null;
  readAt: string | null;
  sentAt: string | null;
  createdAt: string;
};

export const notificationTypeSchema = z.enum(NOTIFICATION_TYPES);

/* --------------------------------- dispatch -------------------------------- */

/**
 * Handing an order to a driver from the Employee Dashboard.
 *
 * A dedicated schema rather than reusing `orderActionSchema`, because the two
 * required fields differ by intent and a shared optional `courierId` would let a
 * dispatcher post an assignment with nobody named in it. The reason is required
 * for a reassignment and refused for a first assignment: there is nothing to
 * explain when an order has never been given to anyone.
 */
export const assignDriverSchema = z.object({
  courierId: uuidSchema,
  note: z.string().trim().max(300).nullable().optional(),
});
export type AssignDriverInput = z.infer<typeof assignDriverSchema>;

export const reassignDriverSchema = z.object({
  courierId: uuidSchema,
  reason: z.string().trim().min(3).max(300),
  note: z.string().trim().max(300).nullable().optional(),
});
export type ReassignDriverInput = z.infer<typeof reassignDriverSchema>;
