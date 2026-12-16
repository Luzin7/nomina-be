import { PushKind } from '@modules/push/services/web-push.sender';
export abstract class NotificationDeliveryRepository {
  abstract claim(input: {
    userId: string;
    workspaceId: string;
    type: PushKind;
    periodKey: string;
  }): Promise<string | null>;

  abstract countSent(userId: string, since: Date): Promise<number>;
  abstract countSentMany(
    userIds: string[],
    since: Date,
  ): Promise<Map<string, number>>;
}
