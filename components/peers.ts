// The apps a file can be given to, as the pages show them.
import { BookOpen, Box, FolderOpen, ImagePlus, Layers3, ScanText } from 'lucide-react'
import { purposes, type Peer } from '../lib/usage'

const icons = {
  MindMesh: ScanText,
  ResearchFlow: BookOpen,
  POII: Layers3,
  'AIM PIM': Box,
  Records: FolderOpen,
  Matlao: ImagePlus,
}
export const peers = (Object.keys(purposes) as Peer[]).map((name) => ({
  name,
  text: purposes[name],
  icon: icons[name],
}))
