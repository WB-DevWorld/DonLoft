// Department folders of a team (docs/departments.md): in one, a person's role there counts instead of
// their role in the workspace. The server decides; this keeps the page from offering what it would refuse.
import type { Item } from './types'
import type { Op } from './remote'
import { ancestry } from './model'

type Role = 'owner' | 'editor' | 'viewer'

/** Whether a person with this role in the workspace may change the item, or what is in the folder. Without an item: the top. */
export const mayChange = (role: Role, x?: Item) => x?.edit ?? role !== 'viewer'

/** The department an item is in, or is itself. */
export const departmentOf = (items: Item[], id: string | null) =>
  ancestry(items, id).find((x) => x.department)

/** Why the server would refuse these changes in a team's workspace, or nothing. */
export function refusedIn(ops: Op[], items: Item[], role: Role, viewOnly: string): string {
  const byId = new Map(items.map((x) => [x.id, x]))
  for (const o of ops) {
    // Stars, tags and colours are each person's own.
    if (o.kind === 'marks') continue
    if (o.kind === 'purge' && role !== 'owner')
      return 'Only this workspace’s managers can delete files forever.'
    const places =
      o.kind === 'folder'
        ? [o.parent]
        : o.kind === 'copy'
          ? [o.source, o.parent]
          : o.kind === 'move'
            ? [o.id, o.parent]
            : o.kind === 'request'
              ? [o.folder]
              : 'id' in o
                ? [o.id]
                : [null]
    for (const id of places) {
      const x = id === null ? undefined : byId.get(id)
      if (x?.department && x.id === ('id' in o && o.id) && role !== 'owner')
        return 'Only this workspace’s managers can change the department ' + x.name + '.'
      // A folder that these same changes make has the rights of the one it is made in.
      if (id !== null && !x && ops.some((y) => 'id' in y && y.id === id && y !== o)) continue
      if (!mayChange(role, x))
        return x?.edit === false && role !== 'viewer'
          ? 'You can view this department, not change it. Ask a workspace manager for editing access.'
          : viewOnly
    }
  }
  return ''
}
