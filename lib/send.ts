// Which ways the Send panel offers. Apart from the panel, which loads only when it is opened.
import type { Item } from './types'

export type Way = 'send' | 'invite' | 'publish'
/** Which ways there are for what was chosen. A sensitive document only goes to people by name. */
export const waysFor = (chosen: Item[]): Way[] =>
  chosen.length !== 1
    ? ['send']
    : chosen[0]!.sensitive
      ? ['invite']
      : chosen[0]!.folder
        ? ['send', 'invite']
        : ['send', 'invite', 'publish']
