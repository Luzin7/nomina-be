import { UserRole } from '@constants/enums';
import { ROLES_KEY } from '@providers/auth/decorators/Roles.decorator';
import { ShoppingController } from './shopping.controller';

const readHandlers = [
  'currentTrip',
  'products',
  'productHistory',
  'missing',
  'checkoutDetail',
  'byTransaction',
] as const;

const writeHandlers = ['dismiss', 'checkout'] as const;

describe('ShoppingController roles', () => {
  it.each(readHandlers)('allows VIEWER on GET handler %s', (handler) => {
    const roles = Reflect.getMetadata(
      ROLES_KEY,
      ShoppingController.prototype[handler],
    ) as UserRole[];
    expect(roles).toContain(UserRole.VIEWER);
  });

  it.each(writeHandlers)(
    'keeps POST handler %s restricted without VIEWER',
    (handler) => {
      const methodRoles = Reflect.getMetadata(
        ROLES_KEY,
        ShoppingController.prototype[handler],
      ) as UserRole[] | undefined;
      const classRoles = Reflect.getMetadata(
        ROLES_KEY,
        ShoppingController,
      ) as UserRole[];
      expect(methodRoles ?? classRoles).not.toContain(UserRole.VIEWER);
    },
  );
});
