export function assignFleet(shifts, vehicles, pinned = new Map()) {
  const working = vehicles.filter(({ unavailable }) => !unavailable);
  const jobs = shifts.map((shift) => {
    const choices = working.filter(({ drivers }) => drivers.some(({ username }) => username === shift.driver))
      .map(({ id }) => id);
    const fixed = pinned.get(shift.id);
    return {
      ...shift,
      choices: fixed ? choices.filter((id) => id === fixed) : choices
        .sort((a, b) => Number(b === shift.vehicleId) - Number(a === shift.vehicleId)),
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
      assigned.set(shift.id, id);
      if (place(index + 1)) return true;
      assigned.delete(shift.id);
      current.pop();
    }
    return false;
  }
  return place(0) ? assigned : null;
}
