import '../../../packages/frontend/ui-kit/src/styles/fonts.css'
import '../../../packages/frontend/ui-kit/src/styles/wenkai.css'
import './demo.css'
import { createRoot } from 'react-dom/client'
import { Player } from './player.tsx'
createRoot(document.getElementById('root')!).render(<Player />)
