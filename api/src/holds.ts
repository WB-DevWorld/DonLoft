/**
 * What must not be deleted for good, as SQL conditions. The arguments are SQL expressions, such as
 * 'e.scope_id'. No holds exist yet, so nothing is held.
 */
export const heldFile = (_scope: string, _file: string) => 'false'
export const heldVersion = (scope: string, file: string, _version: string) => heldFile(scope, file)
/** An entry, or anything below it. */
export const heldBelow = (_scope: string, _entry: string) => 'false'
