import { DEFAULT_TIMEZONE } from '@constants/timezone';
import { ZodValidationPipe } from '@shared/pipes/ZodValidation';
import { isIP } from 'node:net';
import { z } from 'zod';

export function isValidPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hash ||
      Boolean(url.port)
    )
      return false;
    if (
      isIP(host.replace(/^\[|\]$/g, '')) ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local')
    )
      return false;
    return true;
  } catch {
    return false;
  }
}
export function isValidTimezone(value: string): boolean {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: value }));
  } catch {
    return false;
  }
}
const endpoint = z.string().max(2048).refine(isValidPushEndpoint);
const key = z
  .string()
  .min(1)
  .regex(/^[A-Za-z0-9_-]+$/);
export const subscriptionSchema = z.object({
  endpoint,
  keys: z.object({ p256dh: key, auth: key }),
  timezone: z.string().refine(isValidTimezone).default(DEFAULT_TIMEZONE),
});
export const deleteSubscriptionSchema = z.object({ endpoint });
export const SubscriptionPipe = new ZodValidationPipe(subscriptionSchema);
export const DeleteSubscriptionPipe = new ZodValidationPipe(
  deleteSubscriptionSchema,
);
export type SubscriptionInput = z.infer<typeof subscriptionSchema>;
