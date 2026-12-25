/** What someone may do in a workspace, or in a department of a team. Imports nothing, so everything may use it. */
export type Role = 'owner' | 'editor' | 'viewer'
export const rank: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 }
