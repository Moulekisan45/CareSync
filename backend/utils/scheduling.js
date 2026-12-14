const { timeStringToMinutes, minutesToTime12, intervalsOverlap } = require('./time');

/**
 * Merges overlapping or adjacent [start, end) minute intervals.
 */
function mergeIntervals(intervals) {
  if (!intervals.length) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged = [[...sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push([...curr]);
    }
  }
  return merged;
}

/**
 * Clamps doctor break windows to [minMinute, maxMinute] and merges overlaps.
 */
function clampAndMergeBreaks(breaks, minMinute, maxMinute) {
  const clamped = [];
  for (const b of breaks) {
    const bStart = timeStringToMinutes(b.start_time);
    const bEnd = timeStringToMinutes(b.end_time);
    if (bStart !== null && bEnd !== null && bEnd > bStart) {
      const cStart = Math.max(minMinute, bStart);
      const cEnd = Math.min(maxMinute, bEnd);
      if (cEnd > cStart) clamped.push([cStart, cEnd]);
    }
  }
  const mergedBreaks = mergeIntervals(clamped);
  const breakMinutes = mergedBreaks.reduce((acc, [s, e]) => acc + (e - s), 0);
  return { mergedBreaks, breakMinutes };
}

/**
 * Returns the first break window overlapping [startMin, endMin), or null.
 */
function findOverlappingBreak(breaks, startMin, endMin) {
  return breaks.find((b) => {
    const bStart = timeStringToMinutes(b.start_time);
    const bEnd = timeStringToMinutes(b.end_time);
    return bStart !== null && bEnd !== null && intervalsOverlap(startMin, endMin, bStart, bEnd);
  }) || null;
}

function prepareDay({ startMin, endMin, windowStart = 0, windowEnd = 1440, breaks = [] }) {
  const usableStart = Math.max(startMin, windowStart);
  const usableEnd = Math.min(endMin, windowEnd);
  return { usableStart, usableEnd, ...clampAndMergeBreaks(breaks, usableStart, usableEnd) };
}

/**
 * Lazily yields daily time slots aligned to doctor startMin and constrained to [windowStart, windowEnd].
 * Avoids intermediate array allocation and 12-hour string formatting when callers exit early.
 */
function* iterDailyTimeSlots(options, day = prepareDay(options)) {
  const { startMin, duration, buffer = 0 } = options;
  const { usableStart, usableEnd, mergedBreaks } = day;
  const step = duration + buffer;

  for (let cur = startMin; cur + duration <= usableEnd; cur += step) {
    const slotEnd = cur + duration;
    if (cur < usableStart) continue;
    const onBreak = mergedBreaks.some(([bs, be]) => intervalsOverlap(cur, slotEnd, bs, be));
    yield {
      start_minute: cur,
      end_minute: slotEnd,
      duration_mins: duration,
      on_break: onBreak
    };
  }
}

/**
 * Materializes all daily time slots with formatted 12-hour labels.
 */
function generateDailyTimeSlots(options) {
  const day = prepareDay(options);
  const slots = [];
  for (const s of iterDailyTimeSlots(options, day)) {
    slots.push({ ...s, time: minutesToTime12(s.start_minute) });
  }
  return { slots, ...day };
}

/**
 * Computes available working minutes and max daily slot capacity from working hours and breaks.
 */
function computeWorkingSlotCapacity(options) {
  const { duration, buffer = 0 } = options;
  const day = prepareDay(options);
  const { usableStart, usableEnd, mergedBreaks, breakMinutes } = day;
  let openSlotCount = 0;
  for (const s of iterDailyTimeSlots(options, day)) {
    if (!s.on_break) openSlotCount++;
  }
  const availableWorkingMinutes = Math.max(0, (usableEnd - usableStart) - breakMinutes);
  const maxDailyCapacity = Math.min(
    openSlotCount,
    Math.floor(availableWorkingMinutes / (duration + buffer))
  );
  return { availableWorkingMinutes, maxDailyCapacity, mergedBreaks };
}

module.exports = {
  mergeIntervals,
  clampAndMergeBreaks,
  findOverlappingBreak,
  iterDailyTimeSlots,
  generateDailyTimeSlots,
  computeWorkingSlotCapacity
};
