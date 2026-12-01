import { GetProjectionService } from '@modules/report/features/get-projection/get-projection.handler';
import { HorizonMonth } from '@modules/report/valueObjects/ProjectionHorizon';
import { right } from '@shared/core/errors/Either';
import { ProjectionShortfallInsightService } from './projection-shortfall-insight.service';

describe('ProjectionShortfallInsightService', () => {
  const getProjection = {
    execute: jest.fn(),
  } as unknown as jest.Mocked<GetProjectionService>;
  const service = new ProjectionShortfallInsightService(getProjection);

  const givenMonths = (...months: Partial<HorizonMonth>[]) => {
    getProjection.execute.mockResolvedValue(
      right({
        projection: {
          openingBalanceCents: 0,
          months: months as HorizonMonth[],
        },
        horizon: 3,
        generatedAt: new Date('2026-11-01T00:00:00Z'),
      }),
    );
  };

  it('does not report a cash shortage when the projected closing balance is positive', async () => {
    givenMonths({
      key: '2026-11',
      status: 'ok',
      shortfallCents: 5000,
      endBalanceCents: 88000,
    });
    await expect(service.execute({ workspaceId: 'ws-1' })).resolves.toBeNull();
  });

  it('reports the negative closing balance even when the monthly flow is positive', async () => {
    givenMonths({
      key: '2026-11',
      status: 'ok',
      shortfallCents: 0,
      endBalanceCents: -32000,
    });
    await expect(service.execute({ workspaceId: 'ws-1' })).resolves.toEqual({
      code: 'PROJECTION_SHORTFALL',
      severity: 'medium',
      args: { monthKey: '2026-11', amount: 32000 },
      href: '/projections?month=2026-11',
    });
  });

  it('skips months without enough data and reports the first reliable shortage', async () => {
    givenMonths(
      { key: '2026-11', status: 'insufficient', endBalanceCents: -10000 },
      { key: '2026-12', status: 'ok', endBalanceCents: -32000 },
      { key: '2027-01', status: 'ok', endBalanceCents: -50000 },
    );
    await expect(
      service.execute({ workspaceId: 'ws-1' }),
    ).resolves.toMatchObject({
      args: { monthKey: '2026-12', amount: 32000 },
    });
  });
});
