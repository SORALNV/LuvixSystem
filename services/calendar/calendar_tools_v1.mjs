import { calendarConfig } from "./calendar_config_v1.mjs";
import {
  createEvent,
  listCalendars,
  listEvents,
} from "./google_calendar_client_v1.mjs";

function formatTimeRange(start, end, timeZone = calendarConfig.timezone) {
  if (start?.date && !start?.dateTime) return "終日";
  const startDate = start?.dateTime ? new Date(start.dateTime) : null;
  const endDate = end?.dateTime ? new Date(end.dateTime) : null;
  if (!startDate || Number.isNaN(startDate.getTime())) return "時刻不明";

  const fmt = new Intl.DateTimeFormat("ja-JP", {
    timeZone,
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
  });
  if (!endDate || Number.isNaN(endDate.getTime())) return fmt.format(startDate);
  return `${fmt.format(startDate)}-${fmt.format(endDate)}`;
}

export function formatEventsForDiscord({ dateText, events }) {
  const lines = [`Googleカレンダー ${dateText}`];
  if (!events || events.length === 0) {
    lines.push("予定はありません。");
    return lines.join("\n");
  }

  for (const event of events) {
    const summary = String(event?.summary || "（無題）");
    const timeText = formatTimeRange(event?.start, event?.end);
    const location = String(event?.location || "").trim();
    lines.push(`- ${timeText} ${summary}`);
    if (location) lines.push(`  場所: ${location}`);
  }
  return lines.join("\n");
}

export async function toolListCalendars() {
  const calendars = await listCalendars();
  return calendars.map((calendar) => ({
    id: calendar.id,
    summary: calendar.summary,
    primary: Boolean(calendar.primary),
    accessRole: calendar.accessRole,
    selected: Boolean(calendar.selected),
  }));
}

export async function toolListEvents(args = {}) {
  return listEvents({
    calendarId: args.calendarId || calendarConfig.calendarId,
    dateText: args.date || args.dateText || "",
    maxResults: args.maxResults || calendarConfig.maxEvents,
  });
}

export async function toolCreateEvent(args = {}) {
  return createEvent({
    calendarId: args.calendarId || calendarConfig.calendarId,
    summary: args.summary,
    startDateTime: args.startDateTime,
    endDateTime: args.endDateTime,
    description: args.description || "",
    location: args.location || "",
  });
}

export const calendarToolDefinitions = [
  {
    name: "google_calendar.list_calendars",
    description: "List Google calendars available to the authenticated user.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "google_calendar.list_events",
    description: "List events for a calendar on a specific date. Date defaults to today in Asia/Tokyo.",
    inputSchema: {
      type: "object",
      properties: {
        calendarId: { type: "string", description: "Google Calendar ID. Defaults to GOOGLE_CALENDAR_ID or primary." },
        date: { type: "string", description: "Date in YYYY-MM-DD." },
        maxResults: { type: "number", description: "Maximum events to return." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "google_calendar.create_event",
    description: "Create a Google Calendar event. Requires write-capable OAuth scope.",
    inputSchema: {
      type: "object",
      properties: {
        calendarId: { type: "string", description: "Google Calendar ID. Defaults to GOOGLE_CALENDAR_ID or primary." },
        summary: { type: "string", description: "Event title." },
        startDateTime: { type: "string", description: "ISO datetime with timezone, e.g. 2026-05-16T10:00:00+09:00." },
        endDateTime: { type: "string", description: "ISO datetime with timezone, e.g. 2026-05-16T11:00:00+09:00." },
        description: { type: "string", description: "Optional event description." },
        location: { type: "string", description: "Optional location." },
      },
      required: ["summary", "startDateTime", "endDateTime"],
      additionalProperties: false,
    },
  },
];

export async function callCalendarTool(name, args = {}) {
  if (name === "google_calendar.list_calendars") {
    return toolListCalendars(args);
  }
  if (name === "google_calendar.list_events") {
    return toolListEvents(args);
  }
  if (name === "google_calendar.create_event") {
    return toolCreateEvent(args);
  }
  throw new Error(`Unknown calendar tool: ${name}`);
}
