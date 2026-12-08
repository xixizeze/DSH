import React, { useState } from 'react'
import { VoiceConversation } from './VoiceConversation'
import { styles } from './styles'

export function VoicePetPanel() {
  const [, setVoiceActive] = useState(false)
  return (
    <section className="dvp" aria-label="语音桌宠">
      <style>{styles}</style>
      <div className="dvp-shell">
        <VoiceConversation disabled={false} onActiveChange={setVoiceActive} />
      </div>
    </section>
  )
}
