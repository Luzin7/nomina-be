import { evaluatePushTriggers } from '@modules/push/services/evaluate-push-triggers';

describe('evaluatePushTriggers', () => {
  const base = {
    timezone: 'America/Sao_Paulo',
    weeklyEnabled: true,
    weeklyDay: 0,
    weeklyHour: 19,
    hiatusEnabled: true,
    lastActivity: null,
    sentLastSevenDays: 0,
  };
  it('accepts delayed weekly check-in with ISO week', () => {
    expect(
      evaluatePushTriggers({ ...base, now: new Date('2026-12-13T22:40:00Z') }),
    ).toEqual({ type: 'weekly_checkin', periodKey: '2026-W50' });
  });
  it.each(['2026-12-14T00:00:00Z', '2026-12-13T10:59:00Z'])(
    'blocks quiet hours %s',
    (now) => {
      expect(evaluatePushTriggers({ ...base, now: new Date(now) })).toBeNull();
    },
  );
  it('blocks the third delivery', () => {
    expect(
      evaluatePushTriggers({
        ...base,
        now: new Date('2026-12-13T22:00:00Z'),
        sentLastSevenDays: 2,
      }),
    ).toBeNull();
  });
  it('uses last activity local date for a hiatus period', () => {
    expect(
      evaluatePushTriggers({
        ...base,
        weeklyEnabled: false,
        now: new Date('2026-12-13T15:00:00Z'),
        lastActivity: new Date('2026-12-07T01:00:00Z'),
      }),
    ).toEqual({ type: 'hiatus_rescue', periodKey: 'hiatus:2026-12-06' });
  });
  it('requires activity for hiatus', () => {
    expect(
      evaluatePushTriggers({
        ...base,
        weeklyEnabled: false,
        now: new Date('2026-12-13T15:00:00Z'),
      }),
    ).toBeNull();
  });
});
