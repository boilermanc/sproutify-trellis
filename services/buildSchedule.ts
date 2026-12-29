// Post Scheduler cadence in the operator's local timezone. No provider dependencies.
export function buildSchedule(
  startISO: string,
  count: number,
  cadence: 'daily' | 'weekdays' | 'every_2_days' | 'weekly',
  timeOfDay: string,
): string[] {
  if (count <= 0) return [];

  const [hh, mm] = (timeOfDay || '09:00').split(':').map(n => parseInt(n, 10));
  const hours = Number.isFinite(hh) ? hh : 9;
  const minutes = Number.isFinite(mm) ? mm : 0;

  const start = new Date(startISO);
  start.setHours(hours, minutes, 0, 0);

  const results: string[] = [];
  const cursor = new Date(start);

  const stepDays = cadence === 'every_2_days' ? 2 : cadence === 'weekly' ? 7 : 1;

  // For weekdays cadence, even the start date itself must land on a
  // weekday — nudge forward if the chosen start falls on Sat/Sun.
  if (cadence === 'weekdays') {
    while (cursor.getDay() === 0 || cursor.getDay() === 6) {
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  let i = 0;
  while (results.length < count) {
    if (i === 0) {
      results.push(new Date(cursor).toISOString());
    } else {
      if (cadence === 'weekdays') {
        cursor.setDate(cursor.getDate() + 1);
        while (cursor.getDay() === 0 || cursor.getDay() === 6) {
          cursor.setDate(cursor.getDate() + 1);
        }
      } else {
        cursor.setDate(cursor.getDate() + stepDays);
      }
      results.push(new Date(cursor).toISOString());
    }
    i++;
  }

  return results;
}
