const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Karachi", year: "numeric", month: "2-digit",
});

export function earningsMonth(date) {
  const parts = calendar.formatToParts(date);
  return `${parts.find(part => part.type === "year").value}-${parts.find(part => part.type === "month").value}`;
}

// Pakistan standard time is UTC+05:00 for the supported marketplace dates.
export function earningsDayStart(date) {
  return new Date(`${date}T00:00:00+05:00`);
}
