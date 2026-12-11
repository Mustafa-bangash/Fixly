export const reminderKinds = ['DIRECT', 'RELATED', 'SEASONAL'];
export const defaultMaintenancePreferences = () => Object.fromEntries(reminderKinds.map(kind =>
  [kind, { inApp: kind === 'DIRECT', email: false, emailConsentAt: null }]));
export const dateOnly = value => new Date(`${value}T00:00:00.000Z`);
export const dayString = value => value.toISOString().slice(0, 10);
const karachiDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' });
const karachiOffset = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Karachi', timeZoneName: 'longOffset' });
export const businessDay = now => karachiDate.format(now);
export const addDays = (day, days) => dayString(new Date(+dateOnly(day) + days * 86400000));
export function addMonths(day, months) {
  const date = dateOnly(day), original = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(original, last));
  return dayString(date);
}
export function businessStart(day) {
  const utc = dateOnly(day);
  const offset = karachiOffset.formatToParts(utc).find(part => part.type === 'timeZoneName').value;
  const [, sign, hours, minutes] = /^GMT([+-])(\d{2}):(\d{2})$/.exec(offset);
  return new Date(+utc - (sign === '+' ? 1 : -1) * (Number(hours) * 60 + Number(minutes)) * 60000);
}
export function campaignOccurrence(rule, day) {
  const year = Number(day.slice(0, 4));
  const stamp = (y, month, date) => `${y}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
  for (const startYear of [year - 1, year]) {
    const start = stamp(startYear, rule.seasonStartMonth, rule.seasonStartDay);
    const wraps = rule.seasonEndMonth * 100 + rule.seasonEndDay < rule.seasonStartMonth * 100 + rule.seasonStartDay;
    const end = stamp(startYear + Number(wraps), rule.seasonEndMonth, rule.seasonEndDay);
    if (dayString(dateOnly(start)) !== start || dayString(dateOnly(end)) !== end) continue;
    if (start <= day && day <= end) return { key: String(startYear), start, end };
  }
  return null;
}
