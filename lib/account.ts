/** The day an account closes, as people read dates on their device. */
export const closingDay = (at: string | number) =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

/** "A", "A and B", "A, B and C". */
export const namesOf = (names: string[]) =>
  names.length < 2 ? (names[0] ?? '') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)
