import {
  formatEventsForDiscord,
  toolListEvents,
} from "../../calendar/calendar_tools_v1.mjs";

export async function getCalendarDaySummary({ dateText }) {
  const result = await toolListEvents({ date: dateText });
  return formatEventsForDiscord(result);
}
