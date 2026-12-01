import type { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { users } from '@infra/databases/drizzle/schema';
import { randomUUID } from 'node:crypto';

export async function seedUser(
  db: DrizzleService['db'],
  id: string = randomUUID(),
): Promise<string> {
  await db.insert(users).values({
    id,
    email: `${id}@example.test`,
    name: 'Test user',
    passwordHash: 'test-hash',
  });
  return id;
}
