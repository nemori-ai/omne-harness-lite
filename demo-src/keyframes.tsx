import '../../../packages/frontend/ui-kit/src/styles/fonts.css'
import '../../../packages/frontend/ui-kit/src/styles/wenkai.css'
import './demo.css'
import { Scene } from './scene.tsx'
import { JOURNEYS } from './journeys.ts'
import { stateAt } from './player.tsx'
export function Keyframe({ journey = 'watch', step = 1 }: { journey?: string; step?: number }) {
  return <div style={{ position: 'relative', width: 1440, height: 810 }}><Scene s={stateAt(JOURNEYS.find(j => j.key === journey)!, step)} /></div>
}
