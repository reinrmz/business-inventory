import { describe, expect, it } from "vitest";
import {
  addDays,
  calendarDateInZone,
  dayRangeFilter,
  daysBetween,
  formatDateTimeForCsv,
  formatYmdShort,
  isValidTimeZone,
  isValidYmd,
  startOfDayInZone,
  startOfMonth,
  startOfWeek,
  todayInZone,
} from "./timezone";

describe("calendar dates in a zone", () => {
  it("reports Manila's date, not UTC's, just after Manila midnight", () => {
    // 2026-12-03 00:30 in Manila = 2026-12-02 16:30 UTC
    const instant = new Date("2026-12-02T16:30:00Z");
    expect(calendarDateInZone(instant, "Asia/Manila")).toBe("2026-12-03");
    expect(calendarDateInZone(instant, "UTC")).toBe("2026-12-02");
    expect(todayInZone("Asia/Manila", instant)).toBe("2026-12-03");
  });

  it("handles zones behind UTC", () => {
    // 2026-12-03 02:00 UTC = 2026-12-02 21:00 in New York
    expect(calendarDateInZone(new Date("2026-12-03T02:00:00Z"), "America/New_York")).toBe("2026-12-02");
  });
});

describe("startOfDayInZone", () => {
  it("returns local midnight as an instant", () => {
    expect(startOfDayInZone("2026-12-03", "Asia/Manila").toISOString()).toBe("2026-12-02T16:00:00.000Z");
    expect(startOfDayInZone("2026-12-03", "UTC").toISOString()).toBe("2026-12-03T00:00:00.000Z");
    expect(startOfDayInZone("2026-12-03", "America/New_York").toISOString()).toBe("2026-12-03T05:00:00.000Z");
  });

  it("follows daylight saving changes", () => {
    // New York: EDT (-4) in July, EST (-5) in December
    expect(startOfDayInZone("2026-07-15", "America/New_York").toISOString()).toBe("2026-07-15T04:00:00.000Z");
    // DST start day (2026-03-08): midnight still exists, at -5
    expect(startOfDayInZone("2026-03-08", "America/New_York").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    // the day after DST starts begins at -4
    expect(startOfDayInZone("2026-03-09", "America/New_York").toISOString()).toBe("2026-03-09T04:00:00.000Z");
  });

  it("round-trips: the start of a day is on that day", () => {
    for (const tz of ["Asia/Manila", "America/New_York", "Europe/London", "Pacific/Auckland", "UTC"]) {
      for (const ymd of ["2026-01-01", "2026-03-08", "2026-03-29", "2026-11-01", "2026-12-31"]) {
        expect(calendarDateInZone(startOfDayInZone(ymd, tz), tz), `${tz} ${ymd}`).toBe(ymd);
      }
    }
  });
});

describe("calendar arithmetic", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });

  it("counts whole days", () => {
    expect(daysBetween("2026-09-04", "2026-12-03")).toBe(90);
    expect(daysBetween("2026-12-03", "2026-12-03")).toBe(0);
    expect(daysBetween("2026-12-04", "2026-12-03")).toBe(-1);
  });

  it("finds the Sunday week start and month start", () => {
    expect(startOfWeek("2026-12-03")).toBe("2026-11-29"); // Thursday -> Sunday
    expect(startOfWeek("2026-11-29")).toBe("2026-11-29");
    expect(startOfMonth("2026-12-03")).toBe("2026-12-01");
  });
});

describe("dayRangeFilter", () => {
  it("covers whole local days, inclusive of the to-date", () => {
    const r = dayRangeFilter("2026-12-01", "2026-12-03", "Asia/Manila");
    expect(r.gte?.toISOString()).toBe("2026-11-30T16:00:00.000Z");
    expect(r.lt?.toISOString()).toBe("2026-12-03T16:00:00.000Z");
  });

  it("leaves a side open when missing or invalid", () => {
    expect(dayRangeFilter(undefined, null, "UTC")).toEqual({});
    expect(dayRangeFilter("2026-02-30", "nope", "UTC")).toEqual({});
  });
});

describe("validation and formatting", () => {
  it("validates zones and dates", () => {
    expect(isValidTimeZone("Asia/Manila")).toBe(true);
    expect(isValidTimeZone("Mars/Base")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidYmd("2026-02-28")).toBe(true);
    expect(isValidYmd("2026-02-30")).toBe(false);
    expect(isValidYmd("2026-2-3")).toBe(false);
  });

  it("formats without shifting the day", () => {
    expect(formatYmdShort("2026-12-03")).toBe("Dec 3");
    expect(formatDateTimeForCsv(new Date("2026-12-02T16:30:00Z"), "Asia/Manila")).toBe("2026-12-03 00:30");
  });
});
