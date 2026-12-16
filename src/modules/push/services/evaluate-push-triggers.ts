type PushTriggerInput = {
  now: Date;
  timezone: string;
  weeklyEnabled: boolean;
  weeklyDay: number;
  weeklyHour: number;
  hiatusEnabled: boolean;
  lastActivity: Date | null;
  sentLastSevenDays: number;
};
type Trigger = { type: 'weekly_checkin' | 'hiatus_rescue'; periodKey: string };

function localDate(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
  };
}

function isoWeek(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - weekday);
  const weekYear = date.getUTCFullYear();
  const first = new Date(Date.UTC(weekYear, 0, 1));
  const week = Math.ceil(
    ((date.getTime() - first.getTime()) / 86400000 + 1) / 7,
  );
  return `${weekYear}-W${String(week).padStart(2, '0')}`;
}

export function evaluatePushTriggers(input: PushTriggerInput): Trigger | null {
  const local = localDate(input.now, input.timezone);
  if (local.hour < 8 || local.hour >= 21 || input.sentLastSevenDays >= 2)
    return null;
  const weekday = new Date(
    Date.UTC(local.year, local.month - 1, local.day),
  ).getUTCDay();
  if (
    input.weeklyEnabled &&
    weekday === input.weeklyDay &&
    local.hour >= input.weeklyHour
  ) {
    return {
      type: 'weekly_checkin',
      periodKey: isoWeek(local.year, local.month, local.day),
    };
  }
  if (
    !input.hiatusEnabled ||
    !input.lastActivity ||
    local.hour < 10 ||
    local.hour >= 20
  )
    return null;
  if (input.now.getTime() - input.lastActivity.getTime() < 5 * 86400000)
    return null;
  const activity = localDate(input.lastActivity, input.timezone);
  const date = `${activity.year}-${String(activity.month).padStart(2, '0')}-${String(activity.day).padStart(2, '0')}`;
  return { type: 'hiatus_rescue', periodKey: `hiatus:${date}` };
}
