import { PushPreferencesInput } from '@modules/push/features/preferences/push-preferences.dto';

export abstract class PushPreferenceRepository {
  abstract find(userId: string): Promise<PushPreferencesInput | null>;
  abstract ensure(
    userId: string,
    workspaceId: string,
    timezone: string,
  ): Promise<void>;

  abstract update(
    userId: string,
    workspaceId: string,
    input: PushPreferencesInput,
  ): Promise<void>;
}
