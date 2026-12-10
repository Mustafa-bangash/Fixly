const wallFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function karachiWallTime(instant) {
  const p = Object.fromEntries(wallFormatter.formatToParts(instant).map(part => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export function karachiInputToUtc(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('Choose a valid date and time in Asia/Karachi.');
  const target = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(target) || new Date(target).toISOString().slice(0, 16) !== value) throw new Error('Choose a valid calendar date and time.');
  // Resolve a Karachi wall time through Intl, independently of the device timezone.
  const observed = Date.parse(`${karachiWallTime(new Date(target))}:00Z`);
  const result = new Date(target + target - observed);
  if (karachiWallTime(result) !== value) throw new Error('This local time is unavailable. Choose another time.');
  return result.toISOString();
}
export function revisitActionInput(action, pending, localTime) {
  if (!['propose', 'accept', 'reject', 'counter'].includes(action)) throw new Error('Invalid scheduling action.');
  if (action !== 'propose' && !pending?.id) throw new Error('Refresh the pending proposal before responding.');
  return { action, ...(action !== 'propose' && { proposalId: pending.id }),
    ...(['propose', 'counter'].includes(action) && { appointmentAt: karachiInputToUtc(localTime) }) };
}
