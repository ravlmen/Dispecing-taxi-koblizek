export function assignFleet(shifts, vehicles, pinned = new Map()) {
  const working = vehicles.filter(({ unavailable }) => !unavailable);
  const grouped = [];
  for (const shift of [...shifts].sort((a, b) => a.driver.localeCompare(b.driver) || a.startAt.localeCompare(b.startAt))) {
    const last = grouped.at(-1);
    if (last && last.driver === shift.driver && shift.startAt < last.endAt) {
      last.shifts.push(shift);
      if (shift.endAt > last.endAt) last.endAt = shift.endAt;
    } else {
      grouped.push({ driver: shift.driver, startAt: shift.startAt, endAt: shift.endAt, shifts: [shift] });
    }
  }
  const jobs = grouped.map((group) => {
    const choices = working.filter(({ drivers }) => drivers.some(({ username }) => username === group.driver))
      .map(({ id }) => id);
    const fixed = [...new Set(group.shifts.map(({ id }) => pinned.get(id)).filter(Boolean))];
    return {
      ...group,
      choices: fixed.length > 1 ? [] : fixed.length ? choices.filter((id) => id === fixed[0]) : choices
        .sort((a, b) => Number(group.shifts.some(({ vehicleId }) => vehicleId === b))
          - Number(group.shifts.some(({ vehicleId }) => vehicleId === a))),
    };
  });
  if (jobs.some(({ choices }) => !choices.length)) return null;
  jobs.sort((a, b) => a.choices.length - b.choices.length || a.startAt.localeCompare(b.startAt));
  const assigned = new Map();
  const occupied = new Map();
  function place(index) {
    if (index === jobs.length) return true;
    const shift = jobs[index];
    for (const id of shift.choices) {
      const current = occupied.get(id) ?? [];
      if (current.some((other) => other.startAt < shift.endAt && other.endAt > shift.startAt)) continue;
      current.push(shift);
      occupied.set(id, current);
      for (const item of shift.shifts) assigned.set(item.id, id);
      if (place(index + 1)) return true;
      for (const item of shift.shifts) assigned.delete(item.id);
      current.pop();
    }
    return false;
  }
  return place(0) ? assigned : null;
}
