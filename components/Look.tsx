// What a file looks like, small, beside its name in a list to choose from. A photo's name says
// little; other files show the icon of their kind.
import { category, hasPicture } from '../lib/model'
import { latest, type Item } from '../lib/types'
import { Thumb, TypeIcon } from './Visual'
import './look.css'

export function Look({ x }: { x: Item }) {
  const drawn = ['Images', 'Video'].includes(category(x)) || hasPicture(latest(x)?.mime ?? '')
  return (
    <span className="look" aria-hidden="true">
      {drawn ? <Thumb x={x} /> : <TypeIcon x={x} />}
    </span>
  )
}
