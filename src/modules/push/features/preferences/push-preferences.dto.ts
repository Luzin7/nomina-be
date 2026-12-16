import { isValidTimezone } from '@modules/push/features/subscriptions/push-subscription.dto';
import { ZodValidationPipe } from '@shared/pipes/ZodValidation';
import { z } from 'zod';

export const pushPreferencesSchema = z
  .object({
    enabled: z.boolean().optional(),
    weeklyCheckinEnabled: z.boolean().optional(),
    weeklyCheckinDay: z.number().int().min(0).max(6).optional(),
    weeklyCheckinHour: z.number().int().min(8).max(20).optional(),
    hiatusRescueEnabled: z.boolean().optional(),
    timezone: z.string().refine(isValidTimezone).optional(),
  })
  .strict();
export const PushPreferencesPipe = new ZodValidationPipe(pushPreferencesSchema);
export type PushPreferencesInput = z.infer<typeof pushPreferencesSchema>;
