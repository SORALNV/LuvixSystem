import { calendarConfig, requireCalendarConfig } from "./calendar_config_v1.mjs";

export function getTodayInTimeZone(timeZone = calendarConfig.timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  if (!year || !month || !day) {
    throw new Error("Failed to resolve current date in timezone");
  }
  return `${year}-${month}-${day}`;
}

export function normalizeDateInput(input, timeZone = calendarConfig.timezone) {
  const text = String(input || "").trim();
  if (!text) return getTodayInTimeZone(timeZone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new Error("Invalid date format. Use YYYY-MM-DD.");
  }
  return text;
}

function buildDayWindow(dateText) {
  const start = new Date(`${dateText}T00:00:00+09:00`);
  if (Number.isNaN(start.getTime())) {
    throw new Error("Invalid date value.");
  }
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return {
    startIsoUtc: start.toISOString(),
    endIsoUtc: end.toISOString(),
  };
}

export async function fetchGoogleAccessToken() {
  requireCalendarConfig();
  const body = new URLSearchParams({
    client_id: calendarConfig.clientId,
    client_secret: calendarConfig.clientSecret,
    refresh_token: calendarConfig.refreshToken,
    grant_type: "refresh_token",
  });

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!response.ok) {
    const raw = await response.text();
    throw new Error(`Google OAuth token request failed (${response.status}): ${raw.slice(0, 500)}`);
  }

  const data = await response.json();
  const token = String(data?.access_token || "");
  if (!token) {
    throw new Error("Google OAuth token response did not include access_token.");
  }
  return token;
}

async function googleJsonRequest(path, { method = "GET", query = {}, body } = {}) {
  const accessToken = await fetchGoogleAccessToken();
  const url = new URL(`https://www.googleapis.com/calendar/v3${path}`);
  for (const [key, value] of Object.entries(query)) {
    if (value != null && String(value) !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  if (!response.ok) {
    const raw = await response.text();
    throw new Error(`Google Calendar API request failed (${response.status}): ${raw.slice(0, 500)}`);
  }
  return response.json();
}

export async function listCalendars() {
  const data = await googleJsonRequest("/users/me/calendarList", {
    query: {
      minAccessRole: "reader",
      showDeleted: "false",
      showHidden: "true",
    },
  });
  return Array.isArray(data?.items) ? data.items : [];
}

export async function listEvents({ calendarId = calendarConfig.calendarId, dateText = "", maxResults = calendarConfig.maxEvents } = {}) {
  const targetDate = normalizeDateInput(dateText, calendarConfig.timezone);
  const { startIsoUtc, endIsoUtc } = buildDayWindow(targetDate);
  const data = await googleJsonRequest(`/calendars/${encodeURIComponent(calendarId)}/events`, {
    query: {
      timeMin: startIsoUtc,
      timeMax: endIsoUtc,
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: Math.max(1, Math.min(50, Number.parseInt(String(maxResults), 10) || calendarConfig.maxEvents)),
      timeZone: calendarConfig.timezone,
    },
  });
  return {
    dateText: targetDate,
    calendarId,
    events: Array.isArray(data?.items) ? data.items : [],
  };
}

export async function createEvent({
  calendarId = calendarConfig.calendarId,
  summary,
  startDateTime,
  endDateTime,
  description = "",
  location = "",
}) {
  if (!summary || !startDateTime || !endDateTime) {
    throw new Error("createEvent requires summary, startDateTime, and endDateTime.");
  }

  return googleJsonRequest(`/calendars/${encodeURIComponent(calendarId)}/events`, {
    method: "POST",
    body: {
      summary,
      description,
      location,
      start: {
        dateTime: startDateTime,
        timeZone: calendarConfig.timezone,
      },
      end: {
        dateTime: endDateTime,
        timeZone: calendarConfig.timezone,
      },
    },
  });
}
