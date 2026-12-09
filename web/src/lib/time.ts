// All timestamps are stored UTC; people type and read Asia/Karachi (PKT, fixed UTC+5, no DST).
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/; // what <input type="datetime-local"> sends

export function pktToUtc(localIso: string): Date {
  const d = new Date(`${localIso}:00+05:00`);
  if (!LOCAL.test(localIso) || isNaN(d.getTime())) throw new Error(`not a datetime-local value: ${localIso}`);
  return d;
}

const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
export const formatPkt = (d: Date) => `${fmt.format(d)} PKT`;
