export type DispatchPreference = {
  userId: string;
  workspaceId: string;
  timezone: string;
  weeklyCheckinEnabled: boolean;
  weeklyCheckinDay: number;
  weeklyCheckinHour: number;
  hiatusRescueEnabled: boolean;
};
export type DispatchDevice = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};
export abstract class PushDispatchRepository {
  abstract batch(before?: Date): Promise<DispatchPreference[]>;
  abstract preference(
    userId: string,
    workspaceId: string,
  ): Promise<DispatchPreference | null>;

  abstract active(userId: string, workspaceId: string): Promise<boolean>;
  abstract disable(userId: string): Promise<void>;
  abstract devices(userId: string): Promise<DispatchDevice[]>;
  abstract activity(workspaceId: string): Promise<Date | null>;
  abstract watermark(userId: string, now: Date): Promise<void>;
  abstract finish(input: {
    id: string;
    sent: number;
    failed: number;
    now: Date;
  }): Promise<void>;

  abstract prune(id: string, userId: string): Promise<void>;
  abstract sent(id: string, userId: string, now: Date): Promise<void>;
}
