import { useEffect, useRef, useState } from 'react'
import { Monitor, Cpu, Settings2, RefreshCw, Upload, Mic, PlaySquare, Plus, Zap } from 'lucide-react'
import { useWebRTC, AVAILABLE_MODELS, type ModelKey, type WebRTCInitOptions } from './hooks/useWebRTC'
import { useResembleAPI } from './hooks/useResembleAPI'
import { useResembleAudio } from './hooks/useResembleAudio'
import { optimizeReferenceImage } from './utils/imageUtils'
import './index.css'

const MODEL_LABELS: Record<ModelKey, string> = {
  lucy2: '✨ Lucy 2 — Character Transform & Face Swap',
  lucy_restyle: '🎨 Lucy Restyle — Art Style Transfer',
}

const STYLE_PRESETS = [
  // --- Lucy 2 prompts (character/scene edits) ---
  { label: '🧑 Face Swap', prompt: 'Transform into this character, highly detailed, photorealistic, expressive eye tracking, fluid hair motion, cinematic lighting.', model: 'lucy2' as ModelKey },
  { label: '🧑‍🚀 Astronaut', prompt: 'Transform me into an astronaut in a spacesuit, 4k cinematic lens, realistic fabric physics, reflective visor.', model: 'lucy2' as ModelKey },
  { label: '🎅 Santa', prompt: 'Transform me into Santa Claus with a realistic red velvet suit and soft white beard, expressive twinkly eyes, warm lighting.', model: 'lucy2' as ModelKey },
  { label: '🧟 Zombie', prompt: 'Transform me into a zombie, decaying skin textures, fluid movement, dark cinematic horror aesthetic.', model: 'lucy2' as ModelKey },
  // --- Lucy Restyle prompts (art style) ---
  { label: '🎌 Anime', prompt: 'Studio Ghibli style, hand-painted watercolor visuals, fluid animation frames, vivid natural colors.', model: 'lucy_restyle' as ModelKey },
  { label: '🤖 Cyberpunk', prompt: 'Futuristic cyberpunk style, neon volumetric lighting, rainy city atmosphere, electric purple and cyan tones.', model: 'lucy_restyle' as ModelKey },
  { label: '🎨 Pixar 3D', prompt: 'Pixar 3D animation style, cinematic subsurface scattering on skin, expressive facial animation, warm lighting.', model: 'lucy_restyle' as ModelKey },
  { label: '🖤 Manga', prompt: 'Black and white manga illustration, dynamic ink lines, high contrast screen tones, fluid movement.', model: 'lucy_restyle' as ModelKey },
]

const REALISM_BOOSTERS = [
  { id: 'hair', label: '🌊 Fluid Hair', prompt: 'fluid hair physics, dynamic motion' },
  { id: 'eyes', label: '👀 Expressive Eyes', prompt: 'accurate eye tracking, emotional eye expressions' },
  { id: 'skin', label: '👤 Skin Detail', prompt: 'photorealistic skin textures, pores and fine details' },
  { id: 'motion', label: '🏃 Dynamic Motion', prompt: 'accurate facial expression mapping, realistic physical movement' },
]

function App() {
  const [modelKey, setModelKey] = useState<ModelKey>('lucy2')  // Lucy 2 = character transform
  const [stylePrompt, setStylePrompt] = useState('')
  const [referenceFile, setReferenceFile] = useState<File | null>(null)
  const [referencePreview, setReferencePreview] = useState<string>('')
  const [isLive, setIsLive] = useState(false)
  const [connectionStatus, setConnectionStatus] = useState<string>('disconnected')
  const [isApplying, setIsApplying] = useState(false)
  const [isEnhanced, setIsEnhanced] = useState(false) // Default OFF for better facial tracking realism
  const [activeBoosters, setActiveBoosters] = useState<string[]>([])
  const [logs, setLogs] = useState<{ msg: string; type: string; id: number }[]>([])
  const pendingApplyRef = useRef(false)

  // Resemble Voice
  const { voices, isProcessing, apiError, fetchVoices, createRapidClone } = useResembleAPI()
  const { isAudioConnected, connectResembleAudio, disconnectResembleAudio } = useResembleAudio()
  const [activeVoiceUuid, setActiveVoiceUuid] = useState('')
  const [showVoiceCreator, setShowVoiceCreator] = useState(false)
  const [newVoiceName, setNewVoiceName] = useState('')

  const {
    localMediaStream,
    remoteMediaStream,
    isConnecting,
    connectionState,
    streamResolution,
    realtimeClientRef,
    initializeWebRTC,
    cleanupWebRTC,
  } = useWebRTC()

  const rawVideoRef = useRef<HTMLVideoElement>(null)
  const remoteVideoRef = useRef<HTMLVideoElement>(null)
  const cameraStreamRef = useRef<MediaStream | null>(null)

  // Always show camera preview (no tokens used)
  useEffect(() => {
    let active = true
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    })
      .then(stream => {
        if (!active) { stream.getTracks().forEach(t => t.stop()); return }
        cameraStreamRef.current = stream
        const el = rawVideoRef.current
        if (el) { el.srcObject = stream; el.play().catch(() => {}) }
      })
      .catch(e => console.warn('Camera preview error:', e))
    return () => {
      active = false
      cameraStreamRef.current?.getTracks().forEach(t => t.stop())
    }
  }, [])

  // Fetch voices once on mount
  useEffect(() => { fetchVoices() }, []) // eslint-disable-line

  const addLog = (msg: string, type: 'info' | 'error' | 'warn' = 'info') => {
    setLogs(prev => [{ msg, type, id: Date.now() }, ...prev].slice(0, 10))
  }

  const getFullPrompt = () => {
    const base = stylePrompt || 'Transform into this character'
    const boosters = REALISM_BOOSTERS
      .filter(b => activeBoosters.includes(b.id))
      .map(b => b.prompt)
    return boosters.length > 0 ? `${base}, ${boosters.join(', ')}` : base
  }

  // Decart connection lifecycle
  useEffect(() => {
    let active = true
    if (isLive) {
      const connect = async () => {
        let finalImage: Blob | File | undefined = referenceFile || undefined
        
        if (referenceFile && referenceFile.size > 1024 * 1024) {
          addLog(`Optimizing large image: ${(referenceFile.size / 1024 / 1024).toFixed(1)}MB...`, 'warn')
          try {
            finalImage = await optimizeReferenceImage(referenceFile)
            addLog(`Optimization complete: ${(finalImage.size / 1024).toFixed(1)}KB`)
          } catch (e) {
            addLog('Optimization failed, using original', 'error')
          }
        }

        if (!active) return

        const opts: WebRTCInitOptions = {
          modelKey,
          facingMode: 'user',
          initialPrompt: getFullPrompt(),
          initialImage: finalImage,
          onLog: (m, t) => addLog(m, t as any)
        }
        addLog(`Connecting with enhance=${isEnhanced ? 'ON' : 'OFF'}...`)
        initializeWebRTC(opts)
      }
      connect()
    } else {
      cleanupWebRTC()
    }
    return () => { active = false; cleanupWebRTC() }
  }, [modelKey, isLive]) // eslint-disable-line

  // Apply style when boosters or enhance changes
  useEffect(() => {
    if (isLive && connectionState === 'connected' || connectionState === 'generating') {
      applyStyle()
    }
  }, [activeBoosters, isEnhanced])

  // Track connection events to display status
  useEffect(() => {
    const client = realtimeClientRef.current
    if (!client) return
    client.on('connectionChange', (state) => {
      setConnectionStatus(state)
      console.log('[Decart] Connection state:', state)
    })
    client.on('generationTick', ({ seconds }) => {
      console.log('[Decart] Generating - tick:', seconds, 's')
    })
    client.on('error', (err) => {
      console.error('[Decart] Error:', err)
    })
  }, [realtimeClientRef.current]) // eslint-disable-line

  // Switch rawVideoRef to WebRTC stream when live
  useEffect(() => {
    const el = rawVideoRef.current
    if (!el) return
    if (localMediaStream) {
      el.srcObject = localMediaStream
      el.play().catch(() => {})
    } else if (cameraStreamRef.current) {
      el.srcObject = cameraStreamRef.current
      el.play().catch(() => {})
    }
  }, [localMediaStream])

  // Bind output stream
  useEffect(() => {
    const el = remoteVideoRef.current
    if (el && remoteMediaStream) {
      el.srcObject = remoteMediaStream
      el.play().catch(() => {})
    }
  }, [remoteMediaStream])

  // Auto-select first voice
  useEffect(() => {
    if (!activeVoiceUuid && voices.length > 0) setActiveVoiceUuid(voices[0].uuid)
  }, [voices, activeVoiceUuid])

  // Apply style — uses client.set() per official docs
  // Also calls setImage so apply works even mid-session
  const applyStyle = async (retryCount = 0) => {
    // Not live — start live with initialState (best approach)
    if (!isLive) {
      pendingApplyRef.current = true
      setIsLive(true)
      return
    }

    const client = realtimeClientRef.current
    const isReady = connectionState === 'connected' || connectionState === 'generating'

    if (!client || !isReady) {
      // Not connected yet — queue; the connectionChange effect will retry
      pendingApplyRef.current = true
      console.log('[Decart] Apply queued, state:', connectionState)
      return
    }

    setIsApplying(true)
    try {
      // Small delay to let the model stabilise before accepting edits
      if (retryCount === 0) await new Promise(r => setTimeout(r, 500))

      await client.set({
        prompt: getFullPrompt(),
        image: referenceFile ?? undefined,
        enhance: isEnhanced,
      })
      console.log('[Decart] ✅ client.set() success — model:', modelKey,
        '| image:', !!referenceFile, '| enhance:', isEnhanced, '| prompt:', getFullPrompt().substring(0, 60))
      pendingApplyRef.current = false
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      console.error('[Decart] ❌ client.set() error:', msg)
      // Retry once after 2 seconds
      if (retryCount < 2) {
        console.log('[Decart] Retrying apply in 2s...')
        setTimeout(() => applyStyle(retryCount + 1), 2000)
        return
      }
    } finally {
      if (retryCount === 0 || pendingApplyRef.current === false) setIsApplying(false)
    }
  }

  // Fire pending apply when connection state becomes ready
  useEffect(() => {
    const isReady = connectionState === 'connected' || connectionState === 'generating'
    if (isReady && pendingApplyRef.current) {
      // Wait 1s after connection before applying — model needs warmup time
      setTimeout(() => applyStyle(), 1000)
    }
  }, [connectionState]) // eslint-disable-line

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setReferenceFile(file)
    setReferencePreview(URL.createObjectURL(file))
    e.target.value = ''
  }

  const clearReferenceImage = () => {
    setReferenceFile(null)
    setReferencePreview('')
    realtimeClientRef.current?.setImage(null).catch(() => {})
  }

  const handleVoiceUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !newVoiceName) return
    const uuid = await createRapidClone(file, newVoiceName)
    if (uuid) {
      setActiveVoiceUuid(uuid)
      setShowVoiceCreator(false)
      setNewVoiceName('')
    }
  }

  const toggleResemble = () => {
    if (isAudioConnected) {
      disconnectResembleAudio()
    } else if (activeVoiceUuid) {
      connectResembleAudio(activeVoiceUuid)
    } else {
      alert('Please create or select a voice first!')
    }
  }

  const reconnect = () => {
    if (!isLive) return
    cleanupWebRTC()
    setTimeout(() => {
      initializeWebRTC({
        modelKey,
        facingMode: 'user',
        initialPrompt: getFullPrompt(),
        initialImage: referenceFile || undefined,
        onLog: (m, t) => addLog(m, t as any)
      })
    }, 300)
  }

  const handleBoosterToggle = (id: string) => {
    setActiveBoosters(prev => 
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  const toggleLive = () => setIsLive(prev => !prev)

  const liveStatus = !isLive
    ? 'Press ▶ Go Live to start'
    : connectionState === 'connecting' || connectionState === 'reconnecting' ? '⏳ Waking up GPUs…'
    : connectionState === 'failed' ? '⚠️ Connection failed — check API key'
    : connectionState === 'connected' || connectionState === 'generating' ? '✓ Generating live output'
    : `⏳ ${connectionState}…`

  const isOutputLive = isLive && (connectionState === 'connected' || connectionState === 'generating')

  return (
    <div className="app-container">
      {/* ── Sidebar ── */}
      <aside className="sidebar">
        <div className="header">
          <Monitor size={20} /> Decart Studio
        </div>

        <div className="controls scroll-hidden">

          {/* Model */}
          <div className="control-group">
            <label className="section-label"><Cpu size={12} /> AI Model</label>
            <select value={modelKey} onChange={e => { setModelKey(e.target.value as ModelKey) }}>
              {(Object.keys(AVAILABLE_MODELS) as ModelKey[]).map(k => (
                <option key={k} value={k}>{MODEL_LABELS[k]}</option>
              ))}
            </select>
            <div className="status-badges-row">
              <div className={`connection-badge ${connectionState}`}>{liveStatus}</div>
              {streamResolution && isLive && (
                <div className="resolution-badge" title="Exact Native Resolution Pushed to AI">
                   {streamResolution}
                </div>
              )}
            </div>
          </div>

          {/* Style Prompt */}
          <div className="control-group">
            <label className="section-label"><Settings2 size={12} /> Style Prompt</label>

            <div className="preset-grid">
              {STYLE_PRESETS.map(p => (
                <button
                  key={p.label}
                  className={`preset-btn${stylePrompt === p.prompt ? ' active' : ''}`}
                  onClick={() => { setStylePrompt(p.prompt); setModelKey(p.model) }}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <textarea
              className="styled-input prompt-textarea"
              placeholder="Or type a custom style prompt…"
              value={stylePrompt}
              rows={3}
              onChange={e => setStylePrompt(e.target.value)}
            />

            <button
              className={`apply-btn${isApplying ? ' applying' : ''}`}
              onClick={applyStyle}
              disabled={isApplying}
            >
              {isApplying
                ? <><span className="spinner-sm" /> Applying…</>
                : !isLive
                ? <><Zap size={13} /> Go Live + Apply Style</>
                : <><Zap size={13} /> Apply Style</>}
            </button>
          </div>

          {/* Realism Controls */}
          <div className="control-group">
            <div className="section-header-row">
              <label className="section-label" style={{ margin: 0 }}><Cpu size={12} /> Pro Realism Tuning</label>
            </div>
            
            <div className="tuning-grid">
              <div className="tuning-item toggle-item">
                <span className="tuning-label">AI Enhancement</span>
                <button 
                  className={`toggle-switch ${isEnhanced ? 'active' : ''}`} 
                  onClick={() => setIsEnhanced(!isEnhanced)}
                  title="Enhancement makes output cleaner but can feel stiffer. Off is more raw and expressive."
                >
                  <div className="switch-thumb" />
                </button>
              </div>

              <div className="booster-list">
                {REALISM_BOOSTERS.map(b => (
                  <button
                    key={b.id}
                    className={`booster-btn ${activeBoosters.includes(b.id) ? 'active' : ''}`}
                    onClick={() => handleBoosterToggle(b.id)}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Reference Image */}
          <div className="control-group">
            <label className="section-label"><Upload size={12} /> Reference Image</label>
            <div className="upload-container">
              {!referencePreview ? (
                <>
                  <label htmlFor="face-upload" className="upload-zone">
                    <Upload size={16} />
                    <span>Upload face / mask reference</span>
                  </label>
                  <input id="face-upload" type="file" accept="image/*" onChange={handleImageUpload} style={{ display: 'none' }} />
                </>
              ) : (
                <div className="image-preview-container">
                  <img src={referencePreview} alt="Reference" className="image-preview-thumb" />
                  <div className="image-preview-actions">
                    <label htmlFor="face-upload-change" className="img-action-btn change-btn">✎ Change</label>
                    <input id="face-upload-change" type="file" accept="image/*" onChange={handleImageUpload} style={{ display: 'none' }} />
                    <button className="img-action-btn delete-btn" onClick={clearReferenceImage}>✕ Remove</button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Voice Engine */}
          <div className="control-group">
            <div className="section-header-row">
              <label className="section-label" style={{ margin: 0 }}><Mic size={12} /> Voice Engine</label>
              <button className="icon-btn" title="Clone new voice" onClick={() => setShowVoiceCreator(v => !v)}>
                <Plus size={14} />
              </button>
            </div>

            {showVoiceCreator && (
              <div className="creator-card">
                <input type="text" placeholder="Voice name…" className="styled-input" value={newVoiceName} onChange={e => setNewVoiceName(e.target.value)} />
                <label htmlFor="voice-upload" className={`upload-zone inline-upload${!newVoiceName || isProcessing ? ' disabled' : ''}`}>
                  <PlaySquare size={14} />
                  <span>{isProcessing ? 'Building clone…' : 'Upload audio dataset'}</span>
                </label>
                <input id="voice-upload" type="file" accept="audio/*" disabled={!newVoiceName || isProcessing} onChange={handleVoiceUpload} style={{ display: 'none' }} />
                {apiError && <p className="error-text">{apiError}</p>}
              </div>
            )}

            <select className="styled-input" value={activeVoiceUuid} onChange={e => setActiveVoiceUuid(e.target.value)}>
              <option value="" disabled>Select target voice…</option>
              {voices.map(v => <option key={v.uuid} value={v.uuid}>{v.name} — {v.status}</option>)}
            </select>

            <button className={`toggle-voice-btn${isAudioConnected ? ' active' : ''}`} onClick={toggleResemble}>
              {isAudioConnected ? '● Resemble AI Live' : 'Enable Speech-to-Speech'}
            </button>
          </div>

          {/* Diagnostic Logs */}
          {logs.length > 0 && (
            <div className="diagnostic-logs">
              <div className="log-header">⚡ Diagnostics</div>
              <div className="log-list">
                {logs.map(log => (
                  <div key={log.id} className={`log-item ${log.type}`}>
                    {log.msg}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <button className={`go-live-btn${isLive ? ' live' : ''}`} onClick={toggleLive}>
            {isLive ? '⏹ Stop Output' : '▶ Go Live'}
          </button>
          <button className="btn reconnect-btn" onClick={reconnect} disabled={!isLive} title="Reconnect">
            <RefreshCw size={14} />
          </button>
        </div>
      </aside>

      {/* ── Main split view ── */}
      <main className="main-content">
        <div className="split-view">
          <div className="video-section">
            <div className="video-label">Source Input</div>
            <div className="video-wrapper">
              <video ref={rawVideoRef} className="video-element" autoPlay playsInline muted />
            </div>
          </div>

          <div className="split-divider" />

          <div className="video-section">
            <div className="video-label output-label">Live Output</div>
            <div className="video-wrapper output-wrapper">
              <video ref={remoteVideoRef} className="video-element" autoPlay playsInline muted />
              {(!isLive || (connectionState !== 'connected' && connectionState !== 'generating')) && (
                <div className="overlay">
                  {isLive && <div className="loading-spinner" />}
                  <div className="status-text">{liveStatus}</div>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}

export default App
