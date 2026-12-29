// The "Search filters" dialog. Moved out of the main page (App.tsx) unchanged.
import { types } from '../lib/model'
import { Choice, Modal } from './Visual'

export type FilterSetting = { value: string; set: (v: string) => void }

export function SearchFilters(p: {
  type: FilterSetting
  size: FilterSetting
  access: FilterSetting
  time: FilterSetting
  scope: FilterSetting
  reset: () => void
  close: () => void
}) {
  const rows: [string, FilterSetting, string[]][] = [
    ['Type', p.type, ['All types', 'Folders', ...types]],
    ['Size', p.size, ['Any size', 'Under 1 MB', '1 MB or more', '10 MB or more', '100 MB or more']],
    [
      'Access',
      p.access,
      [
        'Any access',
        'Only me',
        'Active link',
        'Expiring soon',
        'In collection',
        'In apps',
        'No app access',
        'Multiple versions',
        'Matlao',
        'AIM PIM',
        'MindMesh',
        'ResearchFlow',
        'Records',
        'POII',
      ],
    ],
    ['Modified in', p.time, ['Any time', '1 day', '7 days', '30 days']],
    ['Show', p.scope, ['All files', 'Shared', 'Public', 'Starred', 'Offline']],
  ]
  return (
    <Modal title="Search filters" close={p.close}>
      <div className="filters">
        {rows.map(([l, s, opts]) => (
          <div className="row" key={l}>
            {l}
            <Choice label={l} value={s.value} onChange={s.set} options={opts} />
          </div>
        ))}
      </div>
      <footer>
        <button
          className="btn"
          onClick={() => {
            p.reset()
            p.close()
          }}
        >
          Reset
        </button>
        <button className="btn primary" onClick={p.close}>
          Show results
        </button>
      </footer>
    </Modal>
  )
}
