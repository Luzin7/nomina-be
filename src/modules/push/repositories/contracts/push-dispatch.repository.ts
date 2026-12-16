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
export type DispatchMemberPair = {
  userId: string;
  workspaceId: string;
};

export abstract class PushDispatchRepository {
  abstract batch(before?: Date): Promise<DispatchPreference[]>;
  abstract preference(
    userId: string,
    workspaceId: string,
  ): Promise<DispatchPreference | null>;

  abstract active(userId: string, workspaceId: string): Promise<boolean>;
  abstract activeMany(pairs: DispatchMemberPair[]): Promise<Set<string>>;
  abstract disable(userId: string): Promise<void>;
  abstract devices(userId: string): Promise<DispatchDevice[]>;
  abstract devicesMany(
    userIds: string[],
  ): Promise<Map<string, DispatchDevice[]>>;

  abstract activity(workspaceId: string): Promise<Date | null>;
  abstract activitiesMany(workspaceIds: string[]): Promise<Map<string, Date>>;
  abstract watermark(userId: string, now: Date): Promise<void>;
  abstract watermarkMany(userIds: string[], now: Date): Promise<void>;
  abstract finish(input: {
    id: string;
    sent: number;
    failed: number;
    now: Date;
  }): Promise<void>;

  abstract prune(id: string, userId: string): Promise<void>;
  abstract sent(id: string, userId: string, now: Date): Promise<void>;
}
