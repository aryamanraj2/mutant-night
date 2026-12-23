/** The machine's own IANA zone, the default for every time in the report. */
export function machineZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The long date in the zone, such as "Monday 21 December 2026". An invalid date comes back as it was given. */
export function localDate(ts: string, timeZone: string): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) {
    return ts;
  }
  const format = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return format.format(date).replace(",", ""); // some ICU versions put a comma after the weekday
}
