import React, { useState, useEffect, useRef } from 'react'
import {
  Play, Pause, RotateCcw, Volume2, VolumeX, Maximize,
  Scissors, Sparkles, Type, Video, Download, Check, Copy,
  Clock, ArrowLeft, RefreshCw, Eye, EyeOff, CheckCircle2, AlertCircle,
  Sliders, Share2, Layers, Flame, Trash2, Plus, Minus, Move, ZoomIn, ZoomOut,
  Crosshair, AlignLeft, AlignCenter, AlignRight, Edit2, Undo, Palette, Music, Mic,
  MicOff, ShieldCheck, Crown, Zap, Radio, Smile, Info, ChevronRight,
  Smartphone, Volume1, Keyboard, X, Upload, FileVideo, Bell
} from 'lucide-react'
import {
  YouTubeIcon, TikTokIcon, InstagramIcon, FacebookIcon, XTwitterIcon,
  PlatformBadge
} from './SocialIcons'
import { saveClipToDevice } from '../services/deviceStorage'

export interface ClipItem {
  id: number
  video_id: number
  user_id?: number | null
  title: string
  start_time: number
  end_time: number
  aspect_ratio: string
  file_path: string | null
  thumbnail_path: string | null
  status: string
  caption_style: string
  created_at: string
  volume_level?: number
  remove_silence?: boolean
  watermark?: boolean
  watermark_text?: string
  transition?: string
  bg_music?: string
  bg_music_volume?: number
  localBlobUrl?: string
  rawBlob?: Blob
  isDeviceStored?: boolean
}

interface TranscriptWord {
  word: string
  start: number
  end: number
  abs_start?: number
  abs_end?: number
}

interface TranscriptSegment {
  id: number
  text: string
  start: number
  end: number
  abs_start?: number
  abs_end?: number
  words: TranscriptWord[]
}

interface ClipTranscriptData {
  clip_id: number
  video_id: number
  title: string
  start_time: number
  end_time: number
  duration: number
  aspect_ratio: string
  caption_style: string
  full_text: string
  segments: TranscriptSegment[]
}

export interface EditableSegment extends TranscriptSegment {
  erased?: boolean
}

export interface CustomTextOverlay {
  id: string
  text: string
  start_time: number
  end_time: number
  position_y: number // % from top (0 - 100)
  position_x: 'left' | 'center' | 'right'
  font_size: number // px (e.g. 24 to 90)
  color: 'yellow' | 'white' | 'red' | 'cyan' | 'purple' | 'green'
  burn: boolean
  erased?: boolean
  animation?: 'none' | 'bounce' | 'slide_up' | 'pulse' | 'glow' | 'wiggle' | 'marquee'
  is_outro?: boolean
}

interface CapCutEditorProps {
  clip: ClipItem
  onClose: () => void
  onClipUpdated: (updatedClip: ClipItem) => void
}

const parseAspectRatio = (raw: string | undefined | null): '9:16' | '16:9' | '1:1' => {
  if (!raw) return '9:16'
  const str = String(raw).toLowerCase()
  if (str.includes('16:9')) return '16:9'
  if (str.includes('1:1')) return '1:1'
  return '9:16'
}

const VIRAL_STICKERS = [
  { emoji: '🔥', label: 'Fire' },
  { emoji: '😱', label: 'Shock' },
  { emoji: '💡', label: 'Insight' },
  { emoji: '👑', label: 'Crown' },
  { emoji: '💯', label: '100%' },
  { emoji: '🎯', label: 'Target' },
  { emoji: '⭐', label: 'Star' },
  { emoji: '🚀', label: 'Rocket' },
  { emoji: '👇', label: 'Look Down' },
  { emoji: '👏', label: 'Clap' },
  { emoji: '💥', label: 'Boom' },
  { emoji: '⚠️', label: 'Warning' },
  { emoji: '👀', label: 'Eyes' },
  { emoji: '🚨', label: 'Alert' },
  { emoji: '❤️', label: 'Love' },
  { emoji: '🙌', label: 'Praise' }
]

export function CapCutEditor({ clip, onClose, onClipUpdated }: CapCutEditorProps) {
  // Player state
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [isPlaying, setIsPlaying] = useState<boolean>(false)
  const [currentTime, setCurrentTime] = useState<number>(0)
  const [duration, setDuration] = useState<number>(clip.end_time - clip.start_time)
  const [isMuted, setIsMuted] = useState<boolean>(false)
  const [playbackRate, setPlaybackRate] = useState<number>(1)
  const [isLooping, setIsLooping] = useState<boolean>(true)
  const [videoCacheBuster, setVideoCacheBuster] = useState<number>(Date.now())
  // External Video & Active Video Source
  const [activeVideoSrc, setActiveVideoSrc] = useState<string>(clip.localBlobUrl || clip.file_path || '')
  const externalFileInputRef = useRef<HTMLInputElement | null>(null)
  // Razor / Scissor Cut Points on Timeline
  const [splitPoints, setSplitPoints] = useState<number[]>([])

  // Editor configuration state
  const [trimStart, setTrimStart] = useState<number>(clip.start_time)
  const [trimEnd, setTrimEnd] = useState<number>(clip.end_time)
  const [clipTitle, setClipTitle] = useState<string>(clip.title)
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1'>(() => parseAspectRatio(clip.aspect_ratio))
  const [captionStyle, setCaptionStyle] = useState<string>(clip.caption_style || 'dark_crisp')
  const [framingMode, setFramingMode] = useState<'smart_face' | 'blur' | 'crop'>('smart_face')
  const [resolution, setResolution] = useState<'4k' | '1080p' | '720p' | '480p'>('1080p')
  const [videoQuality, setVideoQuality] = useState<'ultra' | 'high' | 'balanced'>('high')
  const [burnCaptions, setBurnCaptions] = useState<boolean>(true)

  // 5 Master Editor Sidebar Tabs:
  // 1. transcript (Captions)
  // 2. overlays (Text & Stickers)
  // 3. audio (Audio & Voice)
  // 4. styling (Framing & Style)
  // 5. export (Export & Social)
  const [editorTab, setEditorTab] = useState<'transcript' | 'overlays' | 'audio' | 'styling' | 'export'>('transcript')

  // Text position & scale state
  const [textPositionY, setTextPositionY] = useState<number>(42) // 42% from top (center-chest for vertical reels)
  const [textPositionX, setTextPositionX] = useState<number>(50) // 50% from left (center)
  const [fontSizeScale, setFontSizeScale] = useState<number>(1.0)
  const [showOverlayPreview, setShowOverlayPreview] = useState<boolean>(true)
  const [isEditingActiveCaptionOnVideo, setIsEditingActiveCaptionOnVideo] = useState<boolean>(false)
  const [captionHovered, setCaptionHovered] = useState<boolean>(false)
  const [isDraggingCaption, setIsDraggingCaption] = useState<boolean>(false)
  const videoContainerRef = useRef<HTMLDivElement | null>(null)

  // Transcript & Segment Editing state
  const [transcriptData, setTranscriptData] = useState<ClipTranscriptData | null>(null)
  const [segments, setSegments] = useState<EditableSegment[]>([])
  const [editingSegmentId, setEditingSegmentId] = useState<number | null>(null)
  const [editingSegmentText, setEditingSegmentText] = useState<string>('')
  const [isLoadingTranscript, setIsLoadingTranscript] = useState<boolean>(true)
  const [isEditingText, setIsEditingText] = useState<boolean>(false)
  const [editedFullText, setEditedFullText] = useState<string>('')

  // Custom Text Overlays (Headlines, hooks, stickers)
  const [customOverlays, setCustomOverlays] = useState<CustomTextOverlay[]>([])
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null)

  // Audio, Voiceover & Transitions State
  const [volumeLevel, setVolumeLevel] = useState<number>(clip.volume_level ? Math.round(clip.volume_level * 100) : 100)
  const [vocalBoost, setVocalBoost] = useState<boolean>(true)
  const [removeSilence, setRemoveSilence] = useState<boolean>(clip.remove_silence || false)
  const [bgMusic, setBgMusic] = useState<string>(clip.bg_music || 'none')
  const [bgMusicVolume, setBgMusicVolume] = useState<number>(clip.bg_music_volume ? Math.round(clip.bg_music_volume * 100) : 25)
  const [transition, setTransition] = useState<string>(clip.transition || 'none')

  // Check if user is on Free Tier (defaults to true for non-logged-in / standard users, false for Director or Pro VIP)
  const isFreeTierUser = (() => {
    try {
      const raw = localStorage.getItem('prune_master_user') || localStorage.getItem('clipmaster_user')
      if (raw) {
        const u = JSON.parse(raw)
        if (u.role === 'director' || u.is_pro) return false
      }
    } catch (_) {}
    return true
  })()

  // Free Tier defaults to platform watermark; Pro users get clean watermark-free exports
  const [watermark, setWatermark] = useState<boolean>(() => isFreeTierUser)
  const [watermarkText, setWatermarkText] = useState<string>(isFreeTierUser ? 'ClipMaster AI' : '')

  // Horizontal video framing & face tracking state (0 = left, 50 = center, 100 = right)
  const [videoCropX, setVideoCropX] = useState<number>(50)
  const [hasManualCropped, setHasManualCropped] = useState<boolean>(false)
  const [keyframeCrops, setKeyframeCrops] = useState<Array<{ t: number; crop_x_percent: number }>>([])
  const [isAutoDetectingFace, setIsAutoDetectingFace] = useState<boolean>(false)
  const [isPolishingGrammar, setIsPolishingGrammar] = useState<boolean>(false)

  // Auto-detect speaker face coordinates via backend multi-cascade AI
  const handleDetectSpeakerFace = async () => {
    if (!clip?.id || clip.video_id === 0) {
      showToast('⚠️ No server-side video clip available for auto-detection')
      return
    }
    setIsAutoDetectingFace(true)
    showToast('🔍 AI scanning speaker face, lip motion & movement trajectory...')
    try {
      const res = await fetch(`/api/clips/${clip.id}/detect-face`)
      if (res.ok) {
        const data = await res.json()
        if (typeof data.crop_x_percent === 'number') {
          const rounded = Math.round(data.crop_x_percent)
          setVideoCropX(rounded)
          setHasManualCropped(false)
          if (Array.isArray(data.keyframe_crops)) {
            setKeyframeCrops(data.keyframe_crops)
          }
          showToast(`🎯 Speaker centered at ${rounded}% (${data.mode || 'smart_center'})`)
        }
      } else {
        showToast('⚠️ Face detection completed with default center framing')
      }
    } catch (err) {
      console.warn('Face detection call error:', err)
      showToast('⚠️ Could not run face detection')
    } finally {
      setIsAutoDetectingFace(false)
    }
  }

  // Initial automatic face detection check on clip mount
  useEffect(() => {
    if (!clip?.id || clip.video_id === 0) return
    let isMounted = true
    const checkInitialFace = async () => {
      try {
        const res = await fetch(`/api/clips/${clip.id}/detect-face`)
        if (res.ok) {
          const data = await res.json()
          if (isMounted && typeof data.crop_x_percent === 'number') {
            setVideoCropX(Math.round(data.crop_x_percent))
            if (Array.isArray(data.keyframe_crops)) {
              setKeyframeCrops(data.keyframe_crops)
            }
          }
        }
      } catch (e) {
        // quiet ignore on background initial check
      }
    }
    checkInitialFace()
    return () => { isMounted = false }
  }, [clip.id])

  // Polish English Grammar, Syntax, Punctuation & Proper Nouns
  const handlePolishGrammar = async () => {
    if (!segments || segments.length === 0) {
      showToast('⚠️ No transcript segments available to polish')
      return
    }

    setIsPolishingGrammar(true)
    playSoundEffect('bell')
    showToast('🪄 AI polishing English grammar, syntax & punctuation...')

    try {
      if (clip?.id && clip.video_id !== 0) {
        const res = await fetch(`/api/clips/${clip.id}/polish-grammar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ segments })
        })
        if (res.ok) {
          const data = await res.json()
          if (Array.isArray(data.segments) && data.segments.length > 0) {
            setSegments(data.segments)
            playSoundEffect('pop')
            showToast(`🎉 Grammar Polished! ${data.corrections_made || 0} corrections applied.`)
            return
          }
        }
      }

      // Offline / Client-Side Grammar Normalization Fallback
      const polished = segments.map(seg => {
        let t = seg.text
        t = t.replace(/\bi\b/g, 'I')
             .replace(/\bi'm\b/gi, "I'm")
             .replace(/\bdont\b/gi, "don't")
             .replace(/\bcant\b/gi, "can't")
             .replace(/\bwont\b/gi, "won't")
             .replace(/\bdidnt\b/gi, "didn't")
             .replace(/\bdoesnt\b/gi, "doesn't")
             .replace(/\bisnt\b/gi, "isn't")
             .replace(/\barent\b/gi, "aren't")
             .replace(/\bwasnt\b/gi, "wasn't")
             .replace(/\bwerent\b/gi, "weren't")
             .replace(/\byoure\b/gi, "you're")
             .replace(/\btheyre\b/gi, "they're")
             .replace(/\bthats\b/gi, "that's")
             .replace(/\bwhats\b/gi, "what's")
             .replace(/\bcould\s+of\b/gi, 'could have')
             .replace(/\bwould\s+of\b/gi, 'would have')
             .replace(/\bshould\s+of\b/gi, 'should have')
             .replace(/\bis\s+suppose\s+to\b/gi, 'is supposed to')
             .replace(/\bgod\b/gi, 'God')
             .replace(/\bjesus\b/gi, 'Jesus')
             .replace(/\bchrist\b/gi, 'Christ')
             .replace(/\bbible\b/gi, 'Bible')
             .replace(/\bbayobob\b/gi, 'baobab')
             .replace(/\bzalumi\b/gi, 'Zalumi')
             .replace(/\bketo\b/gi, 'Keto')
             .replace(/\bleyla\b/gi, 'Leyla')
             .replace(/\btommy\b/gi, 'Tommy')
             .replace(/\b(the|to|and|you|in|of|that|is|it|we)\s+\1\b/gi, '$1')

        // Fix sentence capitalization
        t = t.replace(/(^\s*|[.?!]\s+)([a-z])/g, (_, p1, p2) => p1 + p2.toUpperCase())
        return { ...seg, text: t }
      })
      setSegments(polished)
      playSoundEffect('pop')
      showToast('🎉 English grammar & proper nouns polished!')
    } catch (err) {
      console.error('Error polishing grammar:', err)
      showToast('⚠️ Could not complete grammar polish')
    } finally {
      setIsPolishingGrammar(false)
    }
  }

  // AI Voiceover (TTS) & Mic Voiceover State
  const [ttsScript, setTtsScript] = useState<string>('')
  const [isSpeakingTts, setIsSpeakingTts] = useState<boolean>(false)
  const [isRecordingMic, setIsRecordingMic] = useState<boolean>(false)
  const [recordedMicUrl, setRecordedMicUrl] = useState<string | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const micAudioChunksRef = useRef<Blob[]>([])

  // Render job state
  const [isRendering, setIsRendering] = useState<boolean>(false)
  const [renderProgress, setRenderProgress] = useState<number>(0)
  const [renderMessage, setRenderMessage] = useState<string>('')
  const [renderError, setRenderError] = useState<string | null>(null)
  const [renderSuccess, setRenderSuccess] = useState<boolean>(false)

  // Fast Client-Side Export State (Zero-Upload, Device-Local)
  const [isClientExporting, setIsClientExporting] = useState<boolean>(false)
  const [clientExportProgress, setClientExportProgress] = useState<number>(0)
  const [clientExportStatus, setClientExportStatus] = useState<string>('')
  const [clientExportCancelRef, setClientExportCancelRef] = useState<{ cancelled: boolean }>({ cancelled: false })

  // Social metadata state
  const [metadata, setMetadata] = useState<any | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [selectedPlatform, setSelectedPlatform] = useState<'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'x'>('youtube')
  const [showShortcutsModal, setShowShortcutsModal] = useState<boolean>(false)
  const [shortcutToast, setShortcutToast] = useState<string | null>(null)

  // Format seconds to MM:SS.cc
  const formatTimecode = (sec: number) => {
    const m = Math.floor(sec / 60)
    const s = Math.floor(sec % 60)
    const ms = Math.floor((sec % 1) * 10)
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${ms}`
  }

  // Load Transcript & Metadata
  useEffect(() => {
    let isMounted = true
    const fetchTranscript = async () => {
      setIsLoadingTranscript(true)
      try {
        const res = await fetch(`/api/clips/${clip.id}/transcript`)
        if (res.ok) {
          const data: ClipTranscriptData = await res.json()
          if (isMounted) {
            setTranscriptData(data)
            setEditedFullText(data.full_text)
            if (data.segments && data.segments.length > 0) {
              setSegments(data.segments.map(s => ({
                ...s,
                erased: false
              })))
            } else {
              setSegments([])
            }
          }
        }
      } catch (err) {
        console.error('Failed to load clip transcript:', err)
      } finally {
        if (isMounted) setIsLoadingTranscript(false)
      }
    }

    const fetchMetadata = async () => {
      try {
        const res = await fetch(`/api/clips/${clip.id}/metadata`)
        if (res.ok) {
          const data = await res.json()
          if (isMounted) setMetadata(data)
        }
      } catch (err) {
        console.error('Failed to load clip metadata:', err)
      }
    }

    fetchTranscript()
    fetchMetadata()

    // Sync editor controls with active clip
    setTrimStart(clip.start_time)
    setTrimEnd(clip.end_time)
    setClipTitle(clip.title)
    setAspectRatio(parseAspectRatio(clip.aspect_ratio))
    setCaptionStyle(clip.caption_style || 'dark_crisp')
    setVolumeLevel(clip.volume_level ? Math.round(clip.volume_level * 100) : 100)
    setRemoveSilence(clip.remove_silence || false)
    setBgMusic(clip.bg_music || 'none')
    setBgMusicVolume(clip.bg_music_volume ? Math.round(clip.bg_music_volume * 100) : 25)
    setTransition(clip.transition || 'none')
    setWatermark(isFreeTierUser)
    setWatermarkText(isFreeTierUser ? 'ClipMaster AI' : '')
    setRenderError(null)
    setRenderSuccess(false)
    setVideoCacheBuster(Date.now())

    return () => { isMounted = false }
  }, [clip.id])

  // Video time update listener
  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime)
    }
  }

  const handleLoadedMetadata = () => {
    if (videoRef.current) {
      const dur = videoRef.current.duration || 60
      setDuration(dur)
      if (clip.video_id === 0 || !clip.end_time || clip.end_time > dur) {
        setTrimEnd(dur)
      }
    }
  }

  const handleSplitAtPlayhead = () => {
    playSoundEffect('pop')
    const currentT = currentTime
    if (!splitPoints.includes(currentT)) {
      setSplitPoints(prev => [...prev, currentT].sort((a, b) => a - b))
      showToast(`✂️ Split clip at ${formatTimecode(currentT)}`)
    }
  }

  const handleCutStartToPlayhead = () => {
    playSoundEffect('pop')
    const currentT = currentTime
    setTrimStart(currentT)
    showToast(`✂️ Cut away start up to ${formatTimecode(currentT)}`)
  }

  const handleCutEndToPlayhead = () => {
    playSoundEffect('pop')
    const currentT = currentTime
    setTrimEnd(currentT)
    showToast(`✂️ Cut away end after ${formatTimecode(currentT)}`)
  }

  const handleResetCuts = () => {
    setTrimStart(0)
    setTrimEnd(duration)
    setSplitPoints([])
    showToast('🔄 Reset timeline back to full video')
  }

  // Interactive Draggable In/Out Trim Handles on Timeline Track
  const handleStartTrimDrag = (edge: 'start' | 'end', e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation()
    const trackElement = (e.currentTarget as HTMLElement).closest('.video-track-container') as HTMLElement
    if (!trackElement) return

    const rect = trackElement.getBoundingClientRect()
    const handleMove = (moveEv: MouseEvent | TouchEvent) => {
      const clientX = 'touches' in moveEv ? moveEv.touches[0].clientX : (moveEv as MouseEvent).clientX
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
      const targetTime = Math.round(ratio * (duration || 60) * 10) / 10

      if (edge === 'start') {
        const newStart = Math.min(targetTime, Math.max(0, trimEnd - 0.5))
        setTrimStart(newStart)
        seekTo(newStart)
      } else {
        const newEnd = Math.max(targetTime, Math.min(duration || 60, trimStart + 0.5))
        setTrimEnd(newEnd)
        seekTo(newEnd)
      }
    }

    const handleUp = () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
      window.removeEventListener('touchmove', handleMove)
      window.removeEventListener('touchend', handleUp)
    }

    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
    window.addEventListener('touchmove', handleMove)
    window.addEventListener('touchend', handleUp)
  }

  // Interactive Direct Dragging of Captions on Video
  const handleStartCaptionDrag = (e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation()
    if (isEditingActiveCaptionOnVideo) return

    setIsDraggingCaption(true)
    const container = videoContainerRef.current
    if (!container) return

    const handleMove = (moveEvt: MouseEvent | TouchEvent) => {
      moveEvt.preventDefault()
      const rect = container.getBoundingClientRect()
      const clientX = 'touches' in moveEvt ? moveEvt.touches[0].clientX : (moveEvt as MouseEvent).clientX
      const clientY = 'touches' in moveEvt ? moveEvt.touches[0].clientY : (moveEvt as MouseEvent).clientY

      const rawPctX = Math.round(((clientX - rect.left) / rect.width) * 100)
      const rawPctY = Math.round(((clientY - rect.top) / rect.height) * 100)

      // Clamped within video boundaries (12% to 88% horizontally, 10% to 90% vertically)
      const clampedX = Math.max(12, Math.min(88, rawPctX))
      const clampedY = Math.max(10, Math.min(90, rawPctY))
      // Magnetic snapping to center (50%) when within ±3%
      const snappedX = Math.abs(clampedX - 50) <= 3 ? 50 : clampedX
      const snappedY = Math.abs(clampedY - 50) <= 3 ? 50 : clampedY

      setTextPositionX(snappedX)
      setTextPositionY(snappedY)
    }

    const handleUp = () => {
      setIsDraggingCaption(false)
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
      window.removeEventListener('touchmove', handleMove)
      window.removeEventListener('touchend', handleUp)
    }

    window.addEventListener('mousemove', handleMove, { passive: false })
    window.addEventListener('mouseup', handleUp)
    window.addEventListener('touchmove', handleMove, { passive: false })
    window.addEventListener('touchend', handleUp)
  }

  const handleAddCaptionAtPlayhead = () => {
    const id = `caption_${Date.now()}`
    const newOverlay: CustomTextOverlay = {
      id,
      text: 'New Caption Headline',
      start_time: currentTime,
      end_time: Math.min(currentTime + 3.0, duration),
      position_y: 45,
      position_x: 'center',
      font_size: 32,
      color: 'yellow',
      burn: true
    }
    setCustomOverlays(prev => [...prev, newOverlay])
    setSelectedOverlayId(id)
    setEditorTab('overlays')
    showToast(`💬 Added caption at ${formatTimecode(currentTime)}`)
  }

  const handleImportExternalVideoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      const objectUrl = URL.createObjectURL(file)
      setActiveVideoSrc(objectUrl)
      const cleanTitle = file.name.replace(/\.[^/.]+$/, '')
      setClipTitle(cleanTitle)
      setSplitPoints([])
      clip.rawBlob = file
      clip.localBlobUrl = objectUrl
      clip.title = cleanTitle
      clip.video_id = 0
      showToast(`🎬 Imported outside video: "${file.name}"`)
      if (videoRef.current) {
        videoRef.current.src = objectUrl
        videoRef.current.load()
      }
    }
  }

  // Play / Pause toggle
  const togglePlay = () => {
    if (!videoRef.current) return
    if (isPlaying) {
      videoRef.current.pause()
      setIsPlaying(false)
    } else {
      videoRef.current.play()
      setIsPlaying(true)
    }
  }

  // Seek video
  const seekTo = (sec: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime = Math.max(0, Math.min(duration, sec))
      setCurrentTime(videoRef.current.currentTime)
    }
  }

  // Step backward / forward
  const stepTime = (delta: number) => {
    seekTo(currentTime + delta)
  }

  // Speed change
  const handleSpeedChange = (speed: number) => {
    setPlaybackRate(speed)
    if (videoRef.current) {
      videoRef.current.playbackRate = speed
    }
  }

  // Copy to clipboard helper
  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 2500)
  }

  // Web Audio SFX Player (Zero external assets required, 100% reliable)
  const playSoundEffect = (type: 'whoosh' | 'bell' | 'pop' | 'camera') => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
      if (!AudioCtx) return
      const ctx = new AudioCtx()
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.connect(gain)
      gain.connect(ctx.destination)
      const now = ctx.currentTime

      if (type === 'whoosh') {
        osc.type = 'sine'
        osc.frequency.setValueAtTime(160, now)
        osc.frequency.exponentialRampToValueAtTime(750, now + 0.12)
        osc.frequency.exponentialRampToValueAtTime(220, now + 0.28)
        gain.gain.setValueAtTime(0.01, now)
        gain.gain.linearRampToValueAtTime(0.35, now + 0.12)
        gain.gain.linearRampToValueAtTime(0.01, now + 0.28)
        osc.start(now)
        osc.stop(now + 0.28)
      } else if (type === 'bell') {
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(987.77, now)
        gain.gain.setValueAtTime(0.25, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7)
        osc.start(now)
        osc.stop(now + 0.7)
      } else if (type === 'pop') {
        osc.type = 'sine'
        osc.frequency.setValueAtTime(580, now)
        osc.frequency.exponentialRampToValueAtTime(140, now + 0.07)
        gain.gain.setValueAtTime(0.4, now)
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.07)
        osc.start(now)
        osc.stop(now + 0.07)
      } else if (type === 'camera') {
        osc.type = 'square'
        osc.frequency.setValueAtTime(1100, now)
        gain.gain.setValueAtTime(0.25, now)
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.05)
        osc.start(now)
        osc.stop(now + 0.05)
      }
    } catch (err) {
      console.warn('AudioContext SFX notice:', err)
    }
  }

  // AI Voiceover (TTS) browser preview
  const handlePreviewTts = () => {
    const textToRead = ttsScript.trim() || editedFullText.slice(0, 160) || clipTitle
    if (!('speechSynthesis' in window)) {
      alert('Speech synthesis is not supported in this browser.')
      return
    }
    if (isSpeakingTts) {
      window.speechSynthesis.cancel()
      setIsSpeakingTts(false)
      return
    }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(textToRead)
    utterance.rate = 1.05
    utterance.pitch = 1.0
    utterance.onend = () => setIsSpeakingTts(false)
    utterance.onerror = () => setIsSpeakingTts(false)
    setIsSpeakingTts(true)
    window.speechSynthesis.speak(utterance)
  }

  // Microphone Voiceover Recording
  const handleToggleMicRecord = async () => {
    if (isRecordingMic) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop()
      }
      setIsRecordingMic(false)
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        micAudioChunksRef.current = []
        const recorder = new MediaRecorder(stream)
        mediaRecorderRef.current = recorder

        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) micAudioChunksRef.current.push(e.data)
        }

        recorder.onstop = () => {
          const audioBlob = new Blob(micAudioChunksRef.current, { type: 'audio/webm' })
          const url = URL.createObjectURL(audioBlob)
          setRecordedMicUrl(url)
          stream.getTracks().forEach(track => track.stop())
        }

        recorder.start()
        setIsRecordingMic(true)
      } catch (err) {
        console.error('Microphone error:', err)
        alert('Could not access microphone. Please allow microphone permissions in your browser.')
      }
    }
  }

  // Native Direct Social Share Sheet
  const handleDirectShare = async () => {
    const shareUrl = window.location.origin + `/api/clips/${clip.id}/download`
    const title = metadata?.platforms?.[selectedPlatform]?.title || clipTitle || 'Watch this viral short!'
    const text = metadata?.platforms?.[selectedPlatform]?.description || `Check out this 9:16 short mined with Prune Master AI: ${clipTitle}`

    if (navigator.share) {
      try {
        await navigator.share({
          title: title,
          text: text,
          url: shareUrl
        })
      } catch (err) {
        if ((err as any).name !== 'AbortError') {
          copyToClipboard(shareUrl, 'direct_share_link')
        }
      }
    } else {
      copyToClipboard(shareUrl, 'direct_share_link')
    }
  }

  // Segment Handlers
  const handleToggleEraseSegment = (id: number) => {
    setSegments(prev => prev.map(s => s.id === id ? { ...s, erased: !s.erased } : s))
  }

  const handleToggleEraseAllSegments = () => {
    const allErased = segments.length > 0 && segments.every(s => s.erased)
    setSegments(prev => prev.map(s => ({ ...s, erased: !allErased })))
  }

  const handleStartEditSegment = (seg: EditableSegment) => {
    setEditingSegmentId(seg.id)
    setEditingSegmentText(seg.text)
  }

  const handleSaveSegmentEdit = (id: number, customText?: string) => {
    const textToSave = (customText !== undefined ? customText : editingSegmentText).trim()
    setSegments(prev => prev.map(s => {
      if (s.id === id) {
        // Re-generate word timestamps evenly across the segment duration if words exist
        const wordsList = textToSave.split(/\s+/).filter(Boolean)
        const durPerWord = wordsList.length > 0 ? (s.end - s.start) / wordsList.length : 0
        const updatedWords = wordsList.map((w, idx) => ({
          word: w,
          start: s.start + idx * durPerWord,
          end: s.start + (idx + 1) * durPerWord,
          score: 1.0
        }))
        return { ...s, text: textToSave, words: updatedWords }
      }
      return s
    }))
    setEditingSegmentId(null)
    setIsEditingActiveCaptionOnVideo(false)
  }

  const handleCancelSegmentEdit = () => {
    setEditingSegmentId(null)
    setIsEditingActiveCaptionOnVideo(false)
  }

  // Custom Text & Sticker Overlay Handlers
  const handleAddCustomOverlay = (presetText: string = 'VIRAL HOOK 🔥', initialPosY: number = 25, fontSize: number = 42) => {
    const newId = `txt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
    const newOverlay: CustomTextOverlay = {
      id: newId,
      text: presetText,
      start_time: 0,
      end_time: Math.round(duration || 60),
      position_y: initialPosY,
      position_x: 'center',
      font_size: fontSize,
      color: 'yellow',
      burn: true,
      erased: false
    }
    setCustomOverlays(prev => [...prev, newOverlay])
    setSelectedOverlayId(newId)
    setEditorTab('overlays')
  }

  const handleAddSticker = (stickerEmoji: string) => {
    handleAddCustomOverlay(stickerEmoji, 50, 56)
  }

  const handleAddOutroOverlay = (
    presetText: string = '👉 Please Like & Subscribe! 🔔',
    animationType: 'bounce' | 'slide_up' | 'pulse' | 'glow' | 'wiggle' | 'marquee' = 'slide_up'
  ) => {
    const newId = `outro_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
    const outroDuration = 4.5
    const videoLen = duration > 0 ? duration : 60
    const startTime = Math.max(0, videoLen - outroDuration)
    const newOverlay: CustomTextOverlay = {
      id: newId,
      text: presetText,
      start_time: Math.round(startTime * 10) / 10,
      end_time: Math.round(videoLen * 10) / 10,
      position_y: 80,
      position_x: 'center',
      font_size: 44,
      color: 'yellow',
      burn: true,
      erased: false,
      animation: animationType,
      is_outro: true
    }
    setCustomOverlays(prev => [...prev, newOverlay])
    setSelectedOverlayId(newId)
    setEditorTab('overlays')
    if (videoRef.current) {
      videoRef.current.currentTime = startTime
      setCurrentTime(startTime)
    }
    showToast(`🎬 Added Moving Outro (${animationType}) at ${formatTimecode(startTime)}`)
  }

  const handleUpdateOverlay = (id: string, updates: Partial<CustomTextOverlay>) => {
    setCustomOverlays(prev => prev.map(o => o.id === id ? { ...o, ...updates } : o))
  }

  const handleDeleteOverlay = (id: string) => {
    setCustomOverlays(prev => prev.filter(o => o.id !== id))
    if (selectedOverlayId === id) setSelectedOverlayId(null)
  }

  const handleToggleEraseOverlay = (id: string) => {
    setCustomOverlays(prev => prev.map(o => o.id === id ? { ...o, erased: !o.erased } : o))
  }

  // Instant Client-Side Slicing / Trimming / Device Export (Zero Upload / 100% Free)
  const handleInstantDeviceExport = async () => {
    if (!videoRef.current) {
      showToast('⚠️ No video loaded to export')
      return
    }

    const video = videoRef.current
    if (trimEnd <= trimStart) {
      showToast('⚠️ Trim end must be greater than trim start')
      return
    }

    const cancelToken = { cancelled: false }
    setClientExportCancelRef(cancelToken)
    setIsClientExporting(true)
    setClientExportProgress(0)
    setClientExportStatus('Initializing device recording engine...')

    const prevTime = video.currentTime
    const prevPaused = video.paused

    try {
      // 1. Determine target canvas dimensions dynamically based on selected resolution & aspectRatio
      let outWidth = 1080
      let outHeight = 1920
      if (aspectRatio === '16:9') {
        outWidth = resolution === '4k' ? 3840 : (resolution === '720p' ? 1280 : (resolution === '480p' ? 854 : 1920))
        outHeight = resolution === '4k' ? 2160 : (resolution === '720p' ? 720 : (resolution === '480p' ? 480 : 1080))
      } else if (aspectRatio === '1:1') {
        outWidth = resolution === '4k' ? 2160 : (resolution === '720p' ? 720 : (resolution === '480p' ? 480 : 1080))
        outHeight = outWidth
      } else {
        // 9:16 Vertical
        outWidth = resolution === '4k' ? 2160 : (resolution === '720p' ? 720 : (resolution === '480p' ? 480 : 1080))
        outHeight = resolution === '4k' ? 3840 : (resolution === '720p' ? 1280 : (resolution === '480p' ? 854 : 1920))
      }

      const canvas = document.createElement('canvas')
      canvas.width = outWidth
      canvas.height = outHeight
      const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })
      if (!ctx) throw new Error('Could not initialize 2D canvas context')

      // Enable high-fidelity image smoothing
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'

      // 2. Setup video stream (up to 60fps for silky smooth motion) and audio tracks
      const canvasStream = canvas.captureStream(60)
      
      let audioTracks: MediaStreamTrack[] = []
      try {
        if ((video as any).captureStream) {
          audioTracks = (video as any).captureStream().getAudioTracks()
        } else if ((video as any).mozCaptureStream) {
          audioTracks = (video as any).mozCaptureStream().getAudioTracks()
        }
      } catch (audioErr) {
        console.warn('Direct audio stream capture not accessible:', audioErr)
      }

      const tracks = [...canvasStream.getVideoTracks(), ...audioTracks]
      const combinedStream = new MediaStream(tracks)

      // 3. Choose best supported MIME type
      const supportedMimes = [
        'video/mp4;codecs=avc1.640028,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a.40.2',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm'
      ]
      let selectedMime = 'video/webm'
      for (const m of supportedMimes) {
        if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) {
          selectedMime = m
          break
        }
      }

      // High-Fidelity Bitrate Calculation (16-36 Mbps eliminates compression artifacts!)
      let targetBitrate = 16_000_000
      if (resolution === '4k') {
        targetBitrate = videoQuality === 'ultra' ? 36_000_000 : 26_000_000
      } else if (resolution === '1080p') {
        targetBitrate = videoQuality === 'ultra' ? 22_000_000 : (videoQuality === 'balanced' ? 9_000_000 : 16_000_000)
      } else if (resolution === '720p') {
        targetBitrate = videoQuality === 'ultra' ? 12_000_000 : 8_000_000
      } else {
        targetBitrate = 4_000_000
      }

      const isMp4 = selectedMime.includes('mp4')
      const recordedChunks: Blob[] = []
      const recorder = new MediaRecorder(combinedStream, {
        mimeType: selectedMime,
        videoBitsPerSecond: targetBitrate
      })

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunks.push(e.data)
        }
      }

      const totalSecs = Math.max(0.1, trimEnd - trimStart)

      // 4. Seek to trimStart
      video.pause()
      video.currentTime = trimStart
      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked)
          resolve()
        }
        video.addEventListener('seeked', onSeeked)
      })

      recorder.start(100)
      await video.play().catch(() => {})

      // 5. Draw animation frame loop
      await new Promise<void>((resolve, reject) => {
        const drawFrame = () => {
          if (cancelToken.cancelled) {
            try { recorder.stop() } catch {}
            reject(new Error('Export cancelled by user'))
            return
          }

          const currentT = video.currentTime

          // Check if reached trimEnd
          if (currentT >= trimEnd || video.ended) {
            try { recorder.stop() } catch {}
            resolve()
            return
          }

          // Calculate progress %
          const elapsed = Math.max(0, currentT - trimStart)
          const pct = Math.min(99, Math.round((elapsed / totalSecs) * 100))
          setClientExportProgress(pct)
          setClientExportStatus(`Recording locally on your device: ${pct}% (${elapsed.toFixed(1)}s / ${totalSecs.toFixed(1)}s)...`)

          // Clear background
          ctx.fillStyle = '#000000'
          ctx.fillRect(0, 0, outWidth, outHeight)

          // Draw video with aspect ratio framing
          const vw = video.videoWidth || outWidth
          const vh = video.videoHeight || outHeight

          if (framingMode === 'crop' || aspectRatio === '9:16') {
            const scale = Math.max(outWidth / vw, outHeight / vh)
            const dw = vw * scale
            const dh = vh * scale

            // Dynamic camera tracking trajectory or user manual crop
            let activePct = videoCropX
            if (framingMode === 'smart_face' && keyframeCrops && keyframeCrops.length > 0) {
              const relSec = Math.max(0, currentT - trimStart)
              if (keyframeCrops.length === 1) {
                activePct = keyframeCrops[0].crop_x_percent
              } else {
                // Smooth cosine-interpolated camera glide between keyframes
                const prev = keyframeCrops.filter(k => k.t <= relSec).slice(-1)[0]
                const next = keyframeCrops.find(k => k.t > relSec)
                if (prev && next && prev !== next && next.t > prev.t) {
                  const progress = Math.max(0, Math.min(1, (relSec - prev.t) / (next.t - prev.t)))
                  const eased = 0.5 * (1 - Math.cos(Math.PI * progress))
                  activePct = prev.crop_x_percent + (next.crop_x_percent - prev.crop_x_percent) * eased
                } else if (prev) {
                  activePct = prev.crop_x_percent
                } else if (next) {
                  activePct = next.crop_x_percent
                }
              }
            }
            // Exact horizontal framing factor matching preview (0% = left, 50% = center, 100% = right)
            const cropFactor = Math.max(0, Math.min(1, activePct / 100))
            const dx = (outWidth - dw) * cropFactor
            const dy = (outHeight - dh) / 2
            ctx.drawImage(video, dx, dy, dw, dh)
          } else {
            const scale = Math.min(outWidth / vw, outHeight / vh)
            const dw = vw * scale
            const dh = vh * scale
            const dx = (outWidth - dw) / 2
            const dy = (outHeight - dh) / 2
            ctx.drawImage(video, dx, dy, dw, dh)
          }

          // Draw active subtitles if burnCaptions is on
          if (burnCaptions && segments.length > 0) {
            const activeSeg = segments.find(s => currentT >= s.start && currentT <= s.end)
            if (activeSeg) {
              ctx.save()
              const capX = (textPositionX / 100) * outWidth
              const capY = (textPositionY / 100) * outHeight
              const isWordPop = captionStyle.startsWith('word_') || captionStyle === 'dark_crisp' || captionStyle === 'default'

              // Determine text to render: kinetic word-by-word pop or full segment text
              let textToShow = activeSeg.text
              if (isWordPop && activeSeg.words && activeSeg.words.length > 0) {
                const match = activeSeg.words.find(w => currentT >= w.start && currentT <= w.end)
                  || activeSeg.words.filter(w => w.start <= currentT).slice(-1)[0]
                  || activeSeg.words[0]
                if (match?.word) textToShow = match.word.toUpperCase()
              }

              const baseFs = isWordPop ? 28 : 20
              const capFontSize = Math.round(baseFs * fontSizeScale * (outHeight / 1280) * 1.4)
              ctx.textAlign = 'center'
              ctx.textBaseline = 'middle'
              ctx.font = isWordPop
                ? `900 ${capFontSize}px "Arial Black", Impact, sans-serif`
                : `bold ${capFontSize}px sans-serif`

              // Theme configuration based on selected captionStyle
              let textColor = '#ffffff'
              let strokeColor = '#000000'
              let strokeWidth = Math.max(4, Math.round(capFontSize * 0.16))
              let hasBackgroundBox = false
              let boxBgColor = 'rgba(0, 0, 0, 0.65)'

              if (captionStyle === 'word_white') {
                // Crisp White: Pure crisp white text with thick black outline & drop shadow
                textColor = '#ffffff'
                strokeColor = '#000000'
                strokeWidth = Math.max(5, Math.round(capFontSize * 0.2))
              } else if (captionStyle === 'dark_crisp') {
                // Dark Crispy: Crisp pure white text with sleek dark charcoal rounded box
                textColor = '#ffffff'
                strokeColor = '#000000'
                strokeWidth = Math.max(3, Math.round(capFontSize * 0.12))
                hasBackgroundBox = true
                boxBgColor = 'rgba(10, 10, 16, 0.88)'
              } else if (captionStyle === 'clean_white') {
                // Clean Standard White
                textColor = '#ffffff'
                strokeColor = '#000000'
                strokeWidth = Math.max(2, Math.round(capFontSize * 0.1))
                hasBackgroundBox = true
                boxBgColor = 'rgba(0, 0, 0, 0.6)'
              } else if (captionStyle === 'word_red') {
                // Red viral glow with white stroke
                textColor = '#ef4444'
                strokeColor = '#ffffff'
                strokeWidth = Math.max(4, Math.round(capFontSize * 0.16))
              } else if (captionStyle === 'word_yellow') {
                // Vibrant yellow with black border
                textColor = '#facc15'
                strokeColor = '#000000'
                strokeWidth = Math.max(4, Math.round(capFontSize * 0.16))
              } else if (captionStyle === 'phrase_purple') {
                textColor = '#ffffff'
                strokeColor = '#3b0764'
                strokeWidth = Math.max(2, Math.round(capFontSize * 0.1))
                hasBackgroundBox = true
                boxBgColor = 'rgba(88, 28, 135, 0.85)'
              } else if (captionStyle === 'phrase_yellow') {
                textColor = '#facc15'
                strokeColor = '#000000'
                strokeWidth = Math.max(3, Math.round(capFontSize * 0.14))
                hasBackgroundBox = true
                boxBgColor = 'rgba(0, 0, 0, 0.75)'
              }

              // Draw dark crispy background box if needed
              if (hasBackgroundBox) {
                const textMetrics = ctx.measureText(textToShow)
                const boxW = Math.min(outWidth * 0.92, textMetrics.width + 36)
                const boxH = capFontSize * 1.55
                const boxX = capX - boxW / 2
                const boxY = capY - boxH / 2
                ctx.fillStyle = boxBgColor
                ctx.beginPath()
                if (ctx.roundRect) {
                  ctx.roundRect(boxX, boxY, boxW, boxH, 12)
                } else {
                  ctx.fillRect(boxX, boxY, boxW, boxH)
                }
                ctx.fill()
              }

              // Deep drop shadow
              ctx.shadowColor = 'rgba(0, 0, 0, 0.95)'
              ctx.shadowBlur = 12

              // Outer stroke
              ctx.strokeStyle = strokeColor
              ctx.lineWidth = strokeWidth
              ctx.strokeText(textToShow, capX, capY)

              // Text fill
              ctx.fillStyle = textColor
              ctx.fillText(textToShow, capX, capY)
              ctx.restore()
            }
          }

          // Watermark drawing: Applied for Free Tier users or when explicitly enabled
          const shouldApplyWatermark = isFreeTierUser ? true : watermark
          if (shouldApplyWatermark) {
            ctx.save()
            const wmText = (watermarkText || 'ClipMaster AI').trim() || 'ClipMaster AI'
            const wmFontSize = Math.max(14, Math.round(18 * (outHeight / 1080)))
            ctx.font = `bold ${wmFontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`

            const metrics = ctx.measureText(wmText)
            const pillPadX = Math.round(10 * (outWidth / 1080))
            const pillPadY = Math.round(6 * (outHeight / 1080))
            const pillW = metrics.width + pillPadX * 2 + 18
            const pillH = wmFontSize + pillPadY * 2

            // Bottom-right placement
            const pillX = outWidth - pillW - Math.round(20 * (outWidth / 1080))
            const pillY = outHeight - pillH - Math.round(24 * (outHeight / 1080))

            // Dark translucent pill background
            ctx.fillStyle = 'rgba(10, 12, 20, 0.70)'
            ctx.beginPath()
            if (typeof (ctx as any).roundRect === 'function') {
              (ctx as any).roundRect(pillX, pillY, pillW, pillH, 6)
            } else {
              ctx.rect(pillX, pillY, pillW, pillH)
            }
            ctx.fill()

            // Subtle border
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)'
            ctx.lineWidth = 1
            ctx.stroke()

            // Accent dot
            ctx.fillStyle = '#a855f7'
            ctx.beginPath()
            ctx.arc(pillX + pillPadX + 4, pillY + pillH / 2, 3, 0, Math.PI * 2)
            ctx.fill()

            // Watermark Text
            ctx.textAlign = 'left'
            ctx.textBaseline = 'middle'
            ctx.fillStyle = 'rgba(255, 255, 255, 0.90)'
            ctx.shadowColor = 'rgba(0, 0, 0, 0.8)'
            ctx.shadowBlur = 4
            ctx.fillText(wmText, pillX + pillPadX + 14, pillY + pillH / 2)
            ctx.restore()
          }

          // Draw Custom Overlays & Animated Outros
          const activeOverlays = customOverlays.filter(o => !o.erased && currentT >= o.start_time && currentT <= o.end_time)
          for (const o of activeOverlays) {
            ctx.save()

            const posX = o.position_x === 'left' ? outWidth * 0.22 : o.position_x === 'right' ? outWidth * 0.78 : outWidth * 0.5
            let posY = (o.position_y / 100) * outHeight
            const baseFontSize = Math.round(o.font_size * (outHeight / 1280) * 0.8)

            const relO = currentT - o.start_time
            let scaleVal = 1.0
            if (o.animation === 'slide_up') {
              const slideProgress = Math.min(1, relO / 0.4)
              posY += (1 - slideProgress) * 45
            } else if (o.animation === 'bounce') {
              scaleVal = 1 + Math.sin(relO * 8) * 0.08
            } else if (o.animation === 'pulse') {
              scaleVal = 1 + Math.sin(relO * 5) * 0.12
            } else if (o.animation === 'glow') {
              ctx.shadowColor = '#facc15'
              ctx.shadowBlur = 18 + Math.sin(relO * 6) * 12
            }

            const colorMap: Record<string, string> = {
              yellow: '#facc15',
              white: '#ffffff',
              red: '#ef4444',
              cyan: '#06b6d4',
              purple: '#c084fc',
              green: '#22c55e'
            }
            const textColor = colorMap[o.color] || '#facc15'

            ctx.translate(posX, posY)
            ctx.scale(scaleVal, scaleVal)
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.font = `900 ${baseFontSize}px sans-serif`

            ctx.lineJoin = 'round'
            ctx.miterLimit = 2
            ctx.strokeStyle = '#000000'
            ctx.lineWidth = Math.max(4, Math.round(baseFontSize * 0.18))
            ctx.strokeText(o.text, 0, 0)

            ctx.fillStyle = textColor
            ctx.fillText(o.text, 0, 0)

            ctx.restore()
          }

          if (!video.paused && !video.ended) {
            requestAnimationFrame(drawFrame)
          }
        }

        requestAnimationFrame(drawFrame)
      })

      // 6. Complete recording and prepare final Blob
      setClientExportProgress(100)
      setClientExportStatus('Finalizing video file and saving to device storage...')

      const finalBlob = await new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          const b = new Blob(recordedChunks, { type: selectedMime })
          resolve(b)
        }
      })

      // 7. Trigger browser download directly to user's computer/phone
      const downloadUrl = URL.createObjectURL(finalBlob)
      const downloadLink = document.createElement('a')
      const ext = isMp4 ? 'mp4' : 'webm'
      const cleanTitle = (clipTitle.trim() || 'edited_short').replace(/[^a-zA-Z0-9_-]/g, '_')
      downloadLink.href = downloadUrl
      downloadLink.download = `${cleanTitle}_device_export.${ext}`
      document.body.appendChild(downloadLink)
      downloadLink.click()
      document.body.removeChild(downloadLink)

      // 8. Permanently save to device storage (IndexedDB)
      try {
        const localId = `device_${Date.now()}`
        await saveClipToDevice({
          id: localId,
          title: clipTitle.trim() || 'Device Edited Short',
          duration: totalSecs,
          aspectRatio: aspectRatio,
          createdAt: new Date().toISOString(),
          status: 'completed',
          fileSizeBytes: finalBlob.size,
          videoBlob: finalBlob
        }, finalBlob)
        showToast('🎉 Fast Export Complete! Video downloaded & saved to your device.')
      } catch (idbErr) {
        console.warn('Saved to download, but IndexedDB write skipped:', idbErr)
        showToast('🎉 Video downloaded to your device!')
      }

      onClipUpdated({
        ...clip,
        title: clipTitle.trim(),
        aspect_ratio: aspectRatio,
        rawBlob: finalBlob,
        localBlobUrl: downloadUrl,
        isDeviceStored: true
      })
    } catch (err: any) {
      if (!cancelToken.cancelled) {
        console.error('Instant device export error:', err)
        showToast(`❌ Device export error: ${err.message || 'Unknown error'}`)
      }
    } finally {
      setIsClientExporting(false)
      video.pause()
      video.currentTime = prevTime
      if (!prevPaused) {
        video.play().catch(() => {})
      }
    }
  }

  // Trigger Re-Render with User's Edits
  const handleTriggerReRender = async () => {
    if (trimEnd <= trimStart) {
      setRenderError('End time must be greater than start time')
      return
    }

    setIsRendering(true)
    setRenderProgress(10)
    setRenderMessage('Master Editor Studio: Initializing render engine...')
    setRenderError(null)
    setRenderSuccess(false)

    try {
      const cleanRatio = parseAspectRatio(aspectRatio)
      const effectiveWatermark = isFreeTierUser ? true : watermark
      const effectiveWatermarkText = effectiveWatermark ? (watermarkText.trim() || 'ClipMaster AI') : ''

      const effectiveCropX = (framingMode === 'smart_face' && !hasManualCropped) ? undefined : videoCropX

      const queryParams = new URLSearchParams({
        framing_mode: framingMode,
        burn_captions: burnCaptions.toString(),
        caption_style: captionStyle,
        resolution: resolution,
        aspect_ratio: cleanRatio,
        start_time: Math.max(0, trimStart).toFixed(2),
        end_time: Math.max(0.1, trimEnd).toFixed(2),
        title: clipTitle.trim(),
        text_position: `${textPositionX}%,${textPositionY}%`,
        font_size_scale: fontSizeScale.toString(),
        volume_level: (volumeLevel / 100).toString(),
        vocal_boost: vocalBoost.toString(),
        remove_silence: removeSilence.toString(),
        watermark: effectiveWatermark.toString(),
        watermark_text: effectiveWatermarkText,
        transition: transition,
        bg_music: bgMusic,
        bg_music_volume: (bgMusicVolume / 100).toString(),
        ...(effectiveCropX !== undefined ? { crop_x_percent: effectiveCropX.toString() } : {}),
        video_quality: videoQuality
      })

      const renderPayload = {
        framing_mode: framingMode,
        burn_captions: burnCaptions,
        caption_style: captionStyle,
        resolution: resolution,
        aspect_ratio: cleanRatio,
        start_time: Math.max(0, trimStart),
        end_time: Math.max(0.1, trimEnd),
        title: clipTitle.trim(),
        text_position: `${textPositionX}%,${textPositionY}%`,
        font_size_scale: fontSizeScale,
        volume_level: volumeLevel / 100,
        vocal_boost: vocalBoost,
        remove_silence: removeSilence,
        watermark: effectiveWatermark,
        watermark_text: effectiveWatermarkText,
        transition: transition,
        bg_music: bgMusic,
        bg_music_volume: bgMusicVolume / 100,
        crop_x_percent: effectiveCropX,
        video_quality: videoQuality,
        overlays: customOverlays.filter(o => !o.erased),
        edited_segments: segments
      }

      let targetClipId = clip.id
      // If this video was brought from outside and is not yet registered on server
      if (clip.video_id === 0 && clip.rawBlob) {
        setRenderProgress(15)
        setRenderMessage('Master Editor: Uploading outside video to render engine...')
        const uploadData = new FormData()
        uploadData.append('file', clip.rawBlob, `${clipTitle.trim() || 'outside_video'}.mp4`)
        const upRes = await fetch('/api/videos/upload', {
          method: 'POST',
          body: uploadData
        })
        if (!upRes.ok) throw new Error('Could not upload outside video to server engine')
        const vidInfo = await upRes.json()
        const clipRes = await fetch('/api/clips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            video_id: vidInfo.id,
            title: clipTitle.trim(),
            start_time: Math.max(0, trimStart),
            end_time: Math.max(0.1, trimEnd),
            aspect_ratio: cleanRatio,
            caption_style: captionStyle
          })
        })
        if (!clipRes.ok) throw new Error('Could not prepare clip on render engine')
        const createdClip = await clipRes.json()
        targetClipId = createdClip.id
        clip.id = createdClip.id
        clip.video_id = createdClip.video_id
      }

      const res = await fetch(`/api/clips/${targetClipId}/render?${queryParams.toString()}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(renderPayload)
      })

      if (!res.ok) {
        let errorMsg = 'Render initiation failed'
        try {
          const err = await res.json()
          if (res.status === 402) {
            errorMsg = 'Trial Limit Reached: 10 free renders used. Upgrade to Prune Master Pro for unlimited 4K renders.'
          } else if (typeof err.detail === 'string') {
            errorMsg = err.detail
          } else if (Array.isArray(err.detail)) {
            errorMsg = err.detail.map((d: any) => d.msg || JSON.stringify(d)).join(', ')
          } else if (err.message) {
            errorMsg = err.message
          }
        } catch {}
        throw new Error(errorMsg)
      }

      const job = await res.json()

      // Poll job progress
      const pollInterval = setInterval(async () => {
        try {
          const jRes = await fetch(`/api/jobs/${job.id}`)
          if (jRes.ok) {
            const jData = await jRes.json()
            setRenderProgress(jData.progress || 20)
            setRenderMessage(jData.message || 'Processing clip with Master Editor options...')

            if (jData.status === 'completed') {
              clearInterval(pollInterval)
              setIsRendering(false)
              setRenderSuccess(true)
              setRenderProgress(100)
              setRenderMessage('Master Editor: Short rendered and ready in gallery!')

              // Fetch updated clip
              const cRes = await fetch(`/api/clips/${clip.id}`)
              if (cRes.ok) {
                const updated: ClipItem = await cRes.json()
                setVideoCacheBuster(Date.now())
                onClipUpdated(updated)
                if (videoRef.current) {
                  videoRef.current.load()
                }
              }
            } else if (jData.status === 'failed') {
              clearInterval(pollInterval)
              setIsRendering(false)
              setRenderError(jData.message || 'Rendering failed')
            }
          }
        } catch (pollErr) {
          console.error('Job polling error:', pollErr)
        }
      }, 1500)
    } catch (err: any) {
      setIsRendering(false)
      setRenderError(err.message || 'Failed to submit render job')
    }
  }

  // Active word detection for karaoke transcript highlight
  const isWordActive = (wordStart: number, wordEnd: number) => {
    return currentTime >= wordStart && currentTime <= wordEnd
  }

  const isSegmentActive = (segStart: number, segEnd: number) => {
    return currentTime >= segStart && currentTime <= segEnd
  }

  // Shortcut Notification Helper
  const showToast = (msg: string) => {
    setShortcutToast(msg)
    setTimeout(() => {
      setShortcutToast(prev => prev === msg ? null : prev)
    }, 2000)
  }

  // Keyboard Shortcuts Listener for Master Video Editor
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement
      const isInputFocused =
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          (activeEl as HTMLElement).isContentEditable)

      // Always allow Escape to close shortcuts modal or cleanly go back once
      if (e.key === 'Escape') {
        e.preventDefault()
        if (showShortcutsModal) {
          setShowShortcutsModal(false)
        } else {
          onClose()
        }
        return
      }

      // Quick Re-Render: Ctrl+S, Cmd+S, or Ctrl+Enter
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S' || e.key === 'Enter')) {
        e.preventDefault()
        handleTriggerReRender()
        showToast('⚡ Quick Re-Render Triggered!')
        return
      }

      // If user is actively typing inside an input field or textarea, do NOT hijack typing
      if (isInputFocused) {
        return
      }

      // Help Modal: ? or Shift+/
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault()
        setShowShortcutsModal(prev => !prev)
        return
      }

      // Play / Pause: Space or K
      if (e.code === 'Space' || e.key === ' ' || e.key === 'k' || e.key === 'K') {
        e.preventDefault()
        togglePlay()
        showToast(isPlaying ? '⏸️ Paused' : '▶️ Playing')
        return
      }

      // Cut / Split at Playhead: C or S
      if (e.key === 'c' || e.key === 'C' || e.key === 's' || e.key === 'S') {
        e.preventDefault()
        playSoundEffect('pop')
        const absTime = clip.start_time + currentTime
        if (absTime < trimEnd - 0.5) {
          setTrimStart(absTime)
          showToast(`✂️ Cut: In-Point Set to ${formatTimecode(absTime)}`)
        } else {
          showToast(`✂️ Playhead at ${formatTimecode(absTime)}`)
        }
        return
      }

      // Set In-point: [ or I
      if (e.key === '[' || e.key === 'i' || e.key === 'I') {
        e.preventDefault()
        playSoundEffect('pop')
        const newStart = Math.min(clip.start_time + currentTime, trimEnd - 0.5)
        setTrimStart(newStart)
        showToast(`🎬 In-Point Set: ${formatTimecode(newStart)}`)
        return
      }

      // Set Out-point: ] or O
      if (e.key === ']' || e.key === 'o' || e.key === 'O') {
        e.preventDefault()
        playSoundEffect('pop')
        const newEnd = Math.max(clip.start_time + currentTime, trimStart + 0.5)
        setTrimEnd(newEnd)
        showToast(`🎬 Out-Point Set: ${formatTimecode(newEnd)}`)
        return
      }

      // Left / Right Arrow or J / L for scrubbing
      if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
        e.preventDefault()
        const step = e.shiftKey ? 5 : 1
        seekTo(Math.max(0, currentTime - step))
        return
      }
      if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'L') {
        e.preventDefault()
        const step = e.shiftKey ? 5 : 1
        seekTo(Math.min(duration, currentTime + step))
        return
      }

      // Mute / Unmute: M
      if (e.key === 'm' || e.key === 'M') {
        e.preventDefault()
        setIsMuted(prev => {
          showToast(!prev ? '🔇 Muted' : '🔊 Unmuted')
          return !prev
        })
        return
      }

      // Quick Add Text Overlay: T
      if (e.key === 't' || e.key === 'T') {
        e.preventDefault()
        playSoundEffect('pop')
        handleAddCustomOverlay('🔥 VIRAL HOOK', 50, 42)
        setEditorTab('overlays')
        showToast('📝 Text Overlay Added!')
        return
      }

      // Delete / Erase: Delete or Backspace
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        if (selectedOverlayId) {
          handleDeleteOverlay(selectedOverlayId)
          showToast('🗑️ Overlay Deleted')
        } else {
          const activeSeg = segments.find(s => isSegmentActive(s.start, s.end))
          if (activeSeg) {
            handleToggleEraseSegment(activeSeg.id)
            showToast(activeSeg.erased ? '✨ Restored Subtitle' : '🚫 Subtitle Erased')
          }
        }
        return
      }

      // Switch Tabs: 1 to 5
      if (e.key === '1') { setEditorTab('transcript'); showToast('Tab: Captions'); return }
      if (e.key === '2') { setEditorTab('overlays'); showToast('Tab: Text & Stickers'); return }
      if (e.key === '3') { setEditorTab('audio'); showToast('Tab: Audio & Voice'); return }
      if (e.key === '4') { setEditorTab('styling'); showToast('Tab: Framing & Styling'); return }
      if (e.key === '5') { setEditorTab('export'); showToast('Tab: Export & Social'); return }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    isPlaying,
    currentTime,
    duration,
    trimStart,
    trimEnd,
    clip,
    selectedOverlayId,
    segments,
    showShortcutsModal,
    onClose
  ])

  // Trim duration calculation
  const currentTrimDuration = Math.max(0.1, trimEnd - trimStart)

  return (
    <div className="fixed inset-0 z-50 bg-[#090a10]/95 backdrop-blur-2xl flex flex-col text-white overflow-hidden animate-in fade-in duration-200">
      {/* TOP MASTER EDITOR STUDIO HEADER */}
      <header className="h-16 px-4 sm:px-6 border-b border-[#202230] bg-[#0d0e17] flex items-center justify-between shrink-0 gap-3">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <button
            onClick={onClose}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-white transition-all text-xs font-semibold cursor-pointer border border-zinc-700/60 shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Back</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-purple-600 to-indigo-600 flex items-center justify-center text-white shadow-md shrink-0">
              <Scissors className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={clipTitle}
                  onChange={(e) => setClipTitle(e.target.value)}
                  className="bg-transparent text-sm font-bold text-white focus:bg-[#151624] px-1.5 py-0.5 rounded border border-transparent focus:border-purple-500/60 focus:outline-none max-w-[200px] sm:max-w-md truncate"
                  title="Click to edit clip title"
                />
                <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded-full bg-purple-950/80 text-purple-300 border border-purple-800/60 shrink-0 hidden sm:inline-block">
                  Master Editor
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 pl-1.5 truncate">
                Trim: <span className="font-mono text-purple-300">{formatTimecode(trimStart)}</span> &rarr; <span className="font-mono text-purple-300">{formatTimecode(trimEnd)}</span> ({currentTrimDuration.toFixed(1)}s)
              </p>
            </div>
          </div>
        </div>

        {/* Quick Platform Shortcuts & Primary Re-Render CTA */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Platform Quick Badges */}
          <div className="hidden xl:flex items-center gap-1 bg-[#141522] p-1 rounded-xl border border-[#27293d]">
            <button
              onClick={() => { setAspectRatio('9:16'); setSelectedPlatform('tiktok'); setEditorTab('export') }}
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-cyan-400 transition-colors"
              title="Optimize for TikTok"
            >
              <TikTokIcon className="h-4 w-4" />
            </button>
            <button
              onClick={() => { setAspectRatio('9:16'); setSelectedPlatform('instagram'); setEditorTab('export') }}
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-pink-400 transition-colors"
              title="Optimize for Instagram Reels"
            >
              <InstagramIcon className="h-4 w-4" />
            </button>
            <button
              onClick={() => { setAspectRatio('9:16'); setSelectedPlatform('youtube'); setEditorTab('export') }}
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-red-500 transition-colors"
              title="Optimize for YouTube Shorts"
            >
              <YouTubeIcon className="h-4 w-4" />
            </button>
            <button
              onClick={() => { setAspectRatio('9:16'); setSelectedPlatform('facebook'); setEditorTab('export') }}
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-blue-400 transition-colors"
              title="Optimize for Facebook Reels"
            >
              <FacebookIcon className="h-4 w-4" />
            </button>
            <button
              onClick={() => { setAspectRatio('16:9'); setSelectedPlatform('x'); setEditorTab('export') }}
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-200 transition-colors"
              title="Optimize for X"
            >
              <XTwitterIcon className="h-4 w-4" />
            </button>
          </div>

          {/* Import External Video Button */}
          <input
            type="file"
            ref={externalFileInputRef}
            onChange={handleImportExternalVideoFile}
            accept="video/mp4,video/quicktime,video/webm,video/*"
            className="hidden"
          />
          <button
            type="button"
            onClick={() => externalFileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white transition-all text-xs font-semibold cursor-pointer shrink-0 shadow-md transform hover:scale-[1.02]"
            title="Import an external video file from your computer or phone"
          >
            <Upload className="h-4 w-4" />
            <span className="hidden sm:inline">Import Video</span>
          </button>

          {/* Keyboard Shortcuts Trigger Button */}
          <button
            type="button"
            onClick={() => setShowShortcutsModal(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#141522] hover:bg-[#1f2136] border border-[#27293d] text-zinc-300 hover:text-white transition-all text-xs font-semibold cursor-pointer shrink-0"
            title="View Keyboard Shortcuts (or press ?)"
          >
            <Keyboard className="h-4 w-4 text-purple-400" />
            <span className="hidden sm:inline">Shortcuts</span>
            <span className="text-[10px] px-1 rounded bg-zinc-800 text-zinc-400 font-mono">?</span>
          </button>

          {/* Fast Device Export Button (Zero Upload / Instant) */}
          <button
            type="button"
            onClick={handleInstantDeviceExport}
            disabled={isClientExporting || isRendering}
            className="flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 text-white text-xs font-bold shadow-lg shadow-emerald-950/40 transition-all cursor-pointer transform hover:scale-[1.02] disabled:opacity-50 shrink-0"
            title="Instant Export on your device: 0s upload, 0 MB cloud bandwidth, downloads directly to your PC/phone"
          >
            {isClientExporting ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin text-white" />
                <span className="hidden sm:inline">Exporting {clientExportProgress}%...</span>
                <span className="sm:hidden">{clientExportProgress}%</span>
              </>
            ) : (
              <>
                <Zap className="h-4 w-4 text-amber-300 fill-amber-300" />
                <span className="hidden sm:inline">⚡ Fast Device Export</span>
                <span className="sm:hidden">⚡ Export</span>
              </>
            )}
          </button>

          {/* Cloud Server Studio Render */}
          <button
            type="button"
            onClick={handleTriggerReRender}
            disabled={isRendering || isClientExporting}
            className="flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white text-xs font-bold shadow-lg shadow-purple-900/30 transition-all cursor-pointer transform hover:scale-[1.02] disabled:opacity-50 shrink-0"
            title="Render on Cloud Engine (4K, ASS Karaoke Captions, Smart Face Tracking)"
          >
            {isRendering ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                <span className="hidden sm:inline">Cloud {renderProgress}%...</span>
                <span className="sm:hidden">{renderProgress}%</span>
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4 text-amber-300" />
                <span className="hidden sm:inline">☁️ Cloud Render</span>
                <span className="sm:hidden">☁️ Cloud</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* FAST CLIENT-SIDE EXPORT MODAL */}
      {isClientExporting && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-[#0f101b] border border-cyan-500/40 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 text-center relative animate-in fade-in zoom-in-95 duration-150">
            <div className="h-14 w-14 rounded-2xl bg-gradient-to-tr from-cyan-600 to-emerald-500 mx-auto flex items-center justify-center text-white shadow-lg shadow-cyan-950/60">
              <Zap className="h-7 w-7 text-amber-300 fill-amber-300 animate-bounce" />
            </div>

            <div className="space-y-1">
              <h3 className="text-base font-bold text-white">⚡ Instant Device Export</h3>
              <p className="text-xs text-zinc-400">Rendering directly on this device • Zero cloud upload delay</p>
            </div>

            {/* Progress Bar */}
            <div className="space-y-2">
              <div className="w-full bg-zinc-800 rounded-full h-3 overflow-hidden border border-cyan-500/30">
                <div
                  className="bg-gradient-to-r from-cyan-500 via-teal-400 to-emerald-400 h-full transition-all duration-150"
                  style={{ width: `${clientExportProgress}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-xs text-zinc-400 font-mono">
                <span className="truncate max-w-[260px] text-left">{clientExportStatus}</span>
                <span className="font-bold text-cyan-300 text-sm shrink-0">{clientExportProgress}%</span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-cyan-950/30 border border-cyan-500/20 text-[11px] text-cyan-200 text-left space-y-1">
              <div className="flex items-center gap-1.5 font-bold">
                <CheckCircle2 className="h-3.5 w-3.5 text-cyan-400" />
                <span>Device-Only Privacy & Instant Slicing</span>
              </div>
              <p className="text-zinc-400">
                Your video is cut and processed entirely on your machine. When complete, it automatically downloads and saves to your device storage.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                if (clientExportCancelRef) clientExportCancelRef.cancelled = true
                setIsClientExporting(false)
              }}
              className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold cursor-pointer transition-colors"
            >
              Cancel Export
            </button>
          </div>
        </div>
      )}

      {/* RENDER PROGRESS TOAST */}
      {isRendering && (
        <div className="bg-gradient-to-r from-purple-950/90 via-indigo-950/90 to-purple-950/90 border-b border-purple-500/40 px-4 sm:px-6 py-2 flex items-center justify-between text-xs animate-pulse">
          <div className="flex items-center gap-2 text-purple-200 truncate">
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-purple-400 shrink-0" />
            <span className="truncate">{renderMessage}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-28 sm:w-48 bg-zinc-800 rounded-full h-2 overflow-hidden border border-purple-500/30">
              <div
                className="bg-gradient-to-r from-purple-500 to-pink-500 h-full transition-all duration-300"
                style={{ width: `${renderProgress}%` }}
              />
            </div>
            <span className="font-mono text-purple-300 font-bold">{renderProgress}%</span>
          </div>
        </div>
      )}

      {renderSuccess && (
        <div className="bg-emerald-950/90 border-b border-emerald-500/40 px-4 sm:px-6 py-2 flex items-center justify-between text-xs text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            <span>{renderMessage} Your audio, watermark, captions & edits are burned into the MP4.</span>
          </div>
          <button
            onClick={() => setRenderSuccess(false)}
            className="text-emerald-400 hover:text-white font-bold ml-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {renderError && (
        <div className="bg-rose-950/90 border-b border-rose-500/40 px-4 sm:px-6 py-2 flex items-center justify-between text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            <span>Render Notice: {renderError}</span>
          </div>
          <button
            onClick={() => setRenderError(null)}
            className="text-rose-400 hover:text-white font-bold ml-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* MAIN WORKSPACE: 2-COLUMN (LEFT PLAYER + TIMELINE, RIGHT 5-TAB STUDIO) */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* ===================================================================== */}
        {/* LEFT COLUMN: VIDEO PLAYER + TIMELINE SCRUBBER (RESPONSIVE STICKY)     */}
        {/* ===================================================================== */}
        <div className="w-full lg:flex-1 flex flex-col bg-[#0b0c14] border-r border-[#1e202e] overflow-hidden max-h-[45vh] lg:max-h-full">
          {/* Top Video Canvas */}
          <div className="flex-1 relative flex items-center justify-center p-3 sm:p-4 bg-radial from-[#12131f] to-[#07080d] overflow-hidden">
            {/* Aspect Ratio Container */}
            <div
              ref={videoContainerRef}
              className={`relative overflow-hidden rounded-2xl bg-black border-2 border-purple-500/30 shadow-2xl transition-all duration-300 flex items-center justify-center ${
                aspectRatio === '9:16'
                  ? 'h-full max-h-[520px] aspect-[9/16]'
                  : aspectRatio === '1:1'
                  ? 'h-full max-h-[440px] aspect-square'
                  : 'w-full max-w-[740px] aspect-[16/9]'
              }`}
            >
              {activeVideoSrc || clip.file_path ? (
                <video
                  ref={videoRef}
                  src={activeVideoSrc || (clip.file_path ? `${clip.file_path}?t=${videoCacheBuster}` : '')}
                  onTimeUpdate={handleTimeUpdate}
                  onLoadedMetadata={handleLoadedMetadata}
                  onClick={togglePlay}
                  loop={isLooping}
                  className="w-full h-full object-cover cursor-pointer"
                  style={{
                    objectPosition: aspectRatio === '9:16' ? `${videoCropX}% center` : 'center center'
                  }}
                />
              ) : (
                <div className="flex flex-col items-center justify-center p-6 text-center text-zinc-500 space-y-2">
                  <Video className="h-10 w-10 text-purple-500/50 animate-pulse" />
                  <p className="text-xs">No video loaded. Click "Import Video" above to load any MP4/MOV file.</p>
                </div>
              )}

              {/* Overlay Play/Pause Big Center Indicator when paused */}
              {!isPlaying && (activeVideoSrc || clip.file_path) && (
                <button
                  onClick={togglePlay}
                  className="absolute inset-0 m-auto h-14 w-14 rounded-full bg-black/60 hover:bg-black/80 border border-white/20 backdrop-blur-md flex items-center justify-center text-white transition-all transform hover:scale-110 shadow-2xl cursor-pointer"
                >
                  <Play className="h-6 w-6 text-purple-400 translate-x-0.5" />
                </button>
              )}

              {/* Floating Keyboard Shortcut Notification Toast */}
              {shortcutToast && (
                <div className="absolute top-4 inset-x-0 mx-auto w-max max-w-[90%] px-3.5 py-1.5 rounded-full bg-black/85 backdrop-blur-md border border-purple-500/60 text-white text-xs font-bold shadow-2xl flex items-center gap-2 pointer-events-none z-40 animate-in fade-in zoom-in-95 duration-150">
                  <Sparkles className="h-3.5 w-3.5 text-yellow-300 animate-spin" />
                  <span>{shortcutToast}</span>
                </div>
              )}

              {/* LIVE SUBTITLE CAPTION PREVIEW */}
              {showOverlayPreview && burnCaptions && (() => {
                const activeSeg = segments.find(
                  s => !s.erased && currentTime >= s.start && currentTime <= s.end
                )
                if (!activeSeg) return null

                const isWordPop = captionStyle.startsWith('word_') || captionStyle === 'dark_crisp' || captionStyle === 'default'

                // Find active word with smooth continuity so captions never jump back and forth
                let currentWordText = ''
                if (isWordPop && activeSeg.words && activeSeg.words.length > 0) {
                  const match = activeSeg.words.find(w => currentTime >= w.start && currentTime <= w.end)
                    || activeSeg.words.filter(w => w.start <= currentTime).slice(-1)[0]
                    || activeSeg.words[0]
                  currentWordText = match?.word || ''
                }

                const textColor = captionStyle === 'word_red'
                  ? '#ef4444'
                  : (captionStyle === 'word_yellow' || captionStyle === 'phrase_yellow')
                  ? '#facc15'
                  : '#ffffff'

                const isCurrentlyEditingThisSeg = isEditingActiveCaptionOnVideo && editingSegmentId === activeSeg.id

                return (
                  <div
                    className="absolute text-center px-4 z-30 flex items-center justify-center min-h-[64px] pointer-events-none"
                    style={{
                      top: `${textPositionY}%`,
                      left: `${textPositionX}%`,
                      transform: 'translate(-50%, -50%)',
                      maxWidth: '92%'
                    }}
                  >
                    {/* Visual Center Snapping Alignment Guides while dragging */}
                    {isDraggingCaption && (
                      <>
                        {textPositionX === 50 && (
                          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[1px] h-[500px] border-l border-dashed border-yellow-400/70 pointer-events-none z-10" />
                        )}
                        {(textPositionY === 50 || textPositionY === 42) && (
                          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[500px] h-[1px] border-t border-dashed border-yellow-400/70 pointer-events-none z-10" />
                        )}
                      </>
                    )}

                    {isCurrentlyEditingThisSeg ? (
                      /* INLINE ON-VIDEO TEXT & SIZE EDITOR */
                      <div
                        className="pointer-events-auto bg-[#0d0e1a]/95 border-2 border-purple-500 rounded-xl p-3 backdrop-blur-md shadow-2xl flex flex-col gap-2.5 w-full max-w-[420px] z-40 select-none animate-in fade-in zoom-in-95"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-between text-[11px] text-purple-300 font-bold px-0.5">
                          <span className="flex items-center gap-1.5">
                            <Edit2 className="w-3.5 h-3.5 text-purple-400" />
                            <span>Edit Caption on Video</span>
                          </span>
                          <div className="flex items-center gap-1">
                            {/* In-Editor Font Sizing Steppers */}
                            <button
                              type="button"
                              onClick={() => {
                                setFontSizeScale(prev => Math.max(0.5, Math.round((prev - 0.1) * 10) / 10))
                                playSoundEffect('pop')
                              }}
                              className="w-5 h-5 rounded bg-zinc-800 hover:bg-purple-600 text-zinc-300 hover:text-white flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
                              title="Reduce font size"
                            >
                              -
                            </button>
                            <span className="text-[10px] font-mono font-bold text-purple-200 px-1 bg-purple-950/60 rounded border border-purple-800/40">
                              {Math.round(fontSizeScale * 100)}%
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setFontSizeScale(prev => Math.min(2.5, Math.round((prev + 0.1) * 10) / 10))
                                playSoundEffect('pop')
                              }}
                              className="w-5 h-5 rounded bg-zinc-800 hover:bg-purple-600 text-zinc-300 hover:text-white flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
                              title="Increase font size"
                            >
                              +
                            </button>
                          </div>
                        </div>

                        <textarea
                          value={editingSegmentText}
                          onChange={(e) => setEditingSegmentText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault()
                              handleSaveSegmentEdit(activeSeg.id, editingSegmentText)
                            } else if (e.key === 'Escape') {
                              handleCancelSegmentEdit()
                            }
                          }}
                          rows={2}
                          autoFocus
                          className="w-full bg-[#141524] border border-purple-400/60 rounded-lg p-2 text-sm text-white font-bold focus:outline-none focus:border-purple-300 resize-none shadow-inner"
                          placeholder="Type caption text..."
                        />

                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <span>↵ Enter to save • Esc to cancel</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={handleCancelSegmentEdit}
                              className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-semibold cursor-pointer transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveSegmentEdit(activeSeg.id, editingSegmentText)}
                              className="px-3 py-1 rounded-md bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold shadow-md cursor-pointer transition-all active:scale-95 flex items-center gap-1"
                            >
                              <Check className="w-3 h-3" />
                              <span>Save Text</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      /* INTERACTIVE CAPTION DISPLAY WITH FLOATING TOOLBAR & DRAG */
                      <div
                        className={`pointer-events-auto group relative transition-all duration-150 rounded-xl p-2 select-none ${
                          captionHovered ? 'ring-2 ring-purple-500/80 bg-black/40 backdrop-blur-[2px] shadow-xl' : ''
                        } ${isDraggingCaption ? 'cursor-grabbing ring-2 ring-yellow-400/90 bg-black/60 shadow-2xl scale-105' : 'cursor-grab'}`}
                        onMouseDown={(e) => {
                          if (!isEditingActiveCaptionOnVideo) handleStartCaptionDrag(e)
                        }}
                        onTouchStart={(e) => {
                          if (!isEditingActiveCaptionOnVideo) handleStartCaptionDrag(e)
                        }}
                        onMouseEnter={() => setCaptionHovered(true)}
                        onMouseLeave={() => {
                          if (!isEditingActiveCaptionOnVideo && !isDraggingCaption) setCaptionHovered(false)
                        }}
                        onClick={(e) => {
                          e.stopPropagation()
                          setCaptionHovered(true)
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation()
                          setEditingSegmentId(activeSeg.id)
                          setEditingSegmentText(activeSeg.text)
                          setIsEditingActiveCaptionOnVideo(true)
                        }}
                        title="Click and drag to move anywhere • Double click to edit text"
                      >
                        {/* Position Indicator Badge while dragging */}
                        {isDraggingCaption && (
                          <div className="absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-yellow-400 text-black font-mono font-extrabold text-[10px] shadow-lg whitespace-nowrap z-50">
                            X: {textPositionX}% • Y: {textPositionY}%
                          </div>
                        )}

                        {/* Floating On-Video Caption Toolbar */}
                        {(captionHovered || isDraggingCaption) && !isDraggingCaption && (
                          <div
                            className="absolute -top-11 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-[#0c0d18]/95 border border-purple-500/50 shadow-2xl backdrop-blur-md px-2 py-1 rounded-full text-xs z-40 select-none animate-in fade-in zoom-in-95 duration-100 whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {/* Drag Handle */}
                            <div
                              onMouseDown={handleStartCaptionDrag}
                              onTouchStart={handleStartCaptionDrag}
                              className="px-1.5 py-0.5 rounded-full bg-purple-950 hover:bg-purple-800 text-purple-200 hover:text-white flex items-center gap-1 text-[10px] font-bold border border-purple-700/60 cursor-grab active:cursor-grabbing transition-colors"
                              title="Click and drag to move caption freely across the video screen"
                            >
                              <Move className="w-2.5 h-2.5 text-purple-400" />
                              <span className="hidden sm:inline">Move</span>
                            </div>

                            <div className="w-[1px] h-3 bg-zinc-700 mx-0.5" />

                            {/* Reduce Caption Size */}
                            <button
                              type="button"
                              onClick={() => {
                                setFontSizeScale(prev => Math.max(0.5, Math.round((prev - 0.1) * 10) / 10))
                                playSoundEffect('pop')
                              }}
                              className="w-5 h-5 rounded-full bg-zinc-800 hover:bg-purple-600 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer font-bold shadow-sm"
                              title="Reduce caption size (-10%)"
                            >
                              <Minus className="w-3 h-3" />
                            </button>

                            {/* Font Size Percentage Badge */}
                            <span
                              onClick={() => {
                                setFontSizeScale(1.0)
                                playSoundEffect('pop')
                              }}
                              className="px-1.5 py-0.5 rounded-full bg-purple-950/80 border border-purple-800 text-[10px] font-mono font-extrabold text-purple-300 cursor-pointer hover:bg-purple-900 transition-colors"
                              title="Current scale. Click to reset to 100%"
                            >
                              {Math.round(fontSizeScale * 100)}%
                            </span>

                            {/* Increase Caption Size */}
                            <button
                              type="button"
                              onClick={() => {
                                setFontSizeScale(prev => Math.min(2.5, Math.round((prev + 0.1) * 10) / 10))
                                playSoundEffect('pop')
                              }}
                              className="w-5 h-5 rounded-full bg-zinc-800 hover:bg-purple-600 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer font-bold shadow-sm"
                              title="Increase caption size (+10%)"
                            >
                              <Plus className="w-3 h-3" />
                            </button>

                            <div className="w-[1px] h-3 bg-zinc-700 mx-0.5" />

                            {/* Quick Scale Chips */}
                            <div className="flex items-center gap-0.5">
                              {[
                                { label: 'S', scale: 0.8 },
                                { label: 'M', scale: 1.0 },
                                { label: 'L', scale: 1.3 },
                                { label: 'XL', scale: 1.6 }
                              ].map((chip) => (
                                <button
                                  key={chip.label}
                                  type="button"
                                  onClick={() => {
                                    setFontSizeScale(chip.scale)
                                    playSoundEffect('pop')
                                  }}
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-all cursor-pointer ${
                                    Math.abs(fontSizeScale - chip.scale) < 0.05
                                      ? 'bg-purple-600 text-white shadow-sm'
                                      : 'bg-zinc-800/90 text-zinc-400 hover:text-zinc-200'
                                  }`}
                                  title={`${chip.label} (${chip.scale}x)`}
                                >
                                  {chip.label}
                                </button>
                              ))}
                            </div>

                            <div className="w-[1px] h-3 bg-zinc-700 mx-0.5" />

                            {/* Direct Edit Button */}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSegmentId(activeSeg.id)
                                setEditingSegmentText(activeSeg.text)
                                setIsEditingActiveCaptionOnVideo(true)
                              }}
                              className="px-2 py-0.5 rounded-full bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-sm active:scale-95"
                              title="Edit caption text directly"
                            >
                              <Edit2 className="w-2.5 h-2.5" />
                              <span>Edit</span>
                            </button>

                            <div className="w-[1px] h-3 bg-zinc-700 mx-0.5" />

                            {/* 4-Way Directional Movement Pad: Sideways (Left/Right) & Vertical (Up/Down) */}
                            <div className="flex items-center gap-0.5 bg-zinc-900/90 px-1 py-0.5 rounded-full border border-zinc-700/80">
                              {/* Move Left */}
                              <button
                                type="button"
                                onClick={() => {
                                  setTextPositionX(prev => Math.max(12, prev - 4))
                                  playSoundEffect('pop')
                                }}
                                className="w-4 h-4 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white flex items-center justify-center text-[9px] cursor-pointer"
                                title="Move sideways left"
                              >
                                ◀
                              </button>
                              {/* Center Snap */}
                              <button
                                type="button"
                                onClick={() => {
                                  setTextPositionX(50)
                                  setTextPositionY(42)
                                  playSoundEffect('pop')
                                }}
                                className="w-4 h-4 rounded hover:bg-purple-900 text-purple-300 hover:text-white flex items-center justify-center text-[9px] cursor-pointer"
                                title="Snap to center (X: 50%, Y: 42%)"
                              >
                                <Crosshair className="w-2.5 h-2.5" />
                              </button>
                              {/* Move Right */}
                              <button
                                type="button"
                                onClick={() => {
                                  setTextPositionX(prev => Math.min(88, prev + 4))
                                  playSoundEffect('pop')
                                }}
                                className="w-4 h-4 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white flex items-center justify-center text-[9px] cursor-pointer"
                                title="Move sideways right"
                              >
                                ▶
                              </button>
                              {/* Move Up */}
                              <button
                                type="button"
                                onClick={() => {
                                  setTextPositionY(prev => Math.max(10, prev - 4))
                                  playSoundEffect('pop')
                                }}
                                className="w-4 h-4 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white flex items-center justify-center text-[9px] cursor-pointer"
                                title="Move up"
                              >
                                ▲
                              </button>
                              {/* Move Down */}
                              <button
                                type="button"
                                onClick={() => {
                                  setTextPositionY(prev => Math.min(90, prev + 4))
                                  playSoundEffect('pop')
                                }}
                                className="w-4 h-4 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white flex items-center justify-center text-[9px] cursor-pointer"
                                title="Move down"
                              >
                                ▼
                              </button>
                            </div>
                          </div>
                        )}

                        {isWordPop && currentWordText ? (
                          <span
                            className="inline-block font-black tracking-wide uppercase drop-shadow-[0_4px_12px_rgba(0,0,0,0.9)] transition-all"
                            style={{
                              fontSize: `${Math.round(28 * fontSizeScale)}px`,
                              color: textColor,
                              textShadow: '0 0 12px rgba(0,0,0,0.95), 0 2px 4px #000, 2px 2px 0 #000, -2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000',
                              WebkitTextStroke: captionStyle === 'word_red' ? '1.5px #ffffff' : '1.5px #000000',
                              background: captionStyle === 'dark_crisp' ? 'rgba(10, 10, 16, 0.88)' : undefined,
                              padding: captionStyle === 'dark_crisp' ? '6px 16px' : undefined,
                              borderRadius: captionStyle === 'dark_crisp' ? '10px' : undefined,
                              backdropFilter: captionStyle === 'dark_crisp' ? 'blur(6px)' : undefined,
                              border: captionStyle === 'dark_crisp' ? '1px solid rgba(255, 255, 255, 0.12)' : undefined,
                              lineHeight: '1.2'
                            }}
                          >
                            {currentWordText}
                          </span>
                        ) : (
                          <span
                            className="inline-block font-bold tracking-wide leading-snug drop-shadow-[0_3px_8px_rgba(0,0,0,0.9)] transition-all"
                            style={{
                              fontSize: `${Math.round(18 * fontSizeScale)}px`,
                              color: textColor,
                              textShadow: '0 0 8px rgba(0,0,0,0.9), 1px 1px 2px #000, -1px -1px 2px #000',
                              background: captionStyle === 'phrase_purple' ? 'rgba(88, 28, 135, 0.75)' : captionStyle === 'dark_crisp' ? 'rgba(10, 10, 16, 0.88)' : 'rgba(0, 0, 0, 0.55)',
                              padding: '6px 14px',
                              borderRadius: '8px',
                              backdropFilter: 'blur(4px)',
                              border: captionStyle === 'dark_crisp' ? '1px solid rgba(255, 255, 255, 0.12)' : undefined,
                              lineHeight: '1.3'
                            }}
                          >
                            {activeSeg.text}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )
              })()}

              {/* LIVE CUSTOM TEXT & STICKER OVERLAYS */}
              {showOverlayPreview && customOverlays.map((o) => {
                if (o.erased || currentTime < o.start_time || currentTime > o.end_time) return null

                const isSelected = selectedOverlayId === o.id
                const colorMap: Record<string, string> = {
                  yellow: '#facc15',
                  white: '#ffffff',
                  red: '#ef4444',
                  cyan: '#06b6d4',
                  purple: '#c084fc',
                  green: '#22c55e'
                }
                const colorCode = colorMap[o.color] || '#facc15'
                const leftPos = o.position_x === 'left' ? '18%' : o.position_x === 'right' ? '82%' : '50%'
                const animClass = o.animation && o.animation !== 'none'
                  ? o.animation === 'bounce' ? 'anim-outro-bounce'
                  : o.animation === 'slide_up' ? 'anim-outro-slide-up'
                  : o.animation === 'pulse' ? 'anim-outro-pulse'
                  : o.animation === 'glow' ? 'anim-outro-glow'
                  : o.animation === 'wiggle' ? 'anim-outro-wiggle'
                  : o.animation === 'marquee' ? 'anim-outro-marquee'
                  : ''
                  : ''

                return (
                  <div
                    key={o.id}
                    onClick={(e) => {
                      e.stopPropagation()
                      setSelectedOverlayId(o.id)
                      setEditorTab('overlays')
                    }}
                    className={`absolute cursor-pointer transition-all duration-100 z-30 select-none text-center ${
                      isSelected ? 'ring-2 ring-purple-400 ring-offset-2 ring-offset-black/60 rounded px-2' : ''
                    }`}
                    style={{
                      top: `${o.position_y}%`,
                      left: leftPos,
                      transform: 'translate(-50%, -50%)',
                      maxWidth: '85%'
                    }}
                    title="Click to edit, move or resize"
                  >
                    <span
                      className={`font-black uppercase tracking-wider drop-shadow-[0_4px_12px_rgba(0,0,0,0.95)] block ${animClass}`}
                      style={{
                        fontSize: `${Math.round(o.font_size * 0.45)}px`,
                        color: colorCode,
                        textShadow: '0 0 12px rgba(0,0,0,0.95), 2px 2px 0 #000, -2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000'
                      }}
                    >
                      {o.text}
                    </span>
                    {isSelected && (
                      <span className="text-[9px] bg-purple-600 text-white px-1.5 py-0.5 rounded font-sans font-bold shadow inline-block mt-0.5">
                        Active ({o.position_y}% Y{o.animation && o.animation !== 'none' ? ` • ${o.animation}` : ''})
                      </span>
                    )}
                  </div>
                )
              })}

              {/* Canvas Overlay Controls (Top Right: Toggle Placed Text Preview & Quick Add) */}
              <div className="absolute top-3 right-3 flex items-center gap-1.5 z-40">
                <button
                  type="button"
                  onClick={() => setShowOverlayPreview(!showOverlayPreview)}
                  className={`p-1.5 rounded-lg text-xs backdrop-blur-md border transition-all cursor-pointer ${
                    showOverlayPreview
                      ? 'bg-purple-950/80 text-purple-200 border-purple-500/50 hover:bg-purple-900/80'
                      : 'bg-black/70 text-zinc-400 border-zinc-700 hover:text-white'
                  }`}
                  title={showOverlayPreview ? 'Hide live text & stickers' : 'Show live text & stickers'}
                >
                  {showOverlayPreview ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => handleAddCustomOverlay('VIRAL HOOK 🔥', 25)}
                  className="px-2 py-1 rounded-lg text-[10px] font-bold bg-purple-600/90 hover:bg-purple-500 text-white backdrop-blur-md border border-purple-400/40 flex items-center gap-1 transition-all shadow-md cursor-pointer"
                  title="Add custom hook text"
                >
                  <Plus className="h-3 w-3" />
                  <span>Text</span>
                </button>
              </div>

              {/* Aspect Ratio Badge Overlay */}
              <div className="absolute top-3 left-3 px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-md text-[10px] font-mono text-purple-300 border border-purple-500/30 pointer-events-none">
                {aspectRatio === '9:16' ? '📱 9:16' : aspectRatio === '1:1' ? '🔳 1:1' : '🖥️ 16:9'}
              </div>

              {/* Downlayer Quick Burn Captions Toggle Icon */}
              <button
                type="button"
                onClick={() => {
                  playSoundEffect('pop')
                  setBurnCaptions(!burnCaptions)
                }}
                className={`absolute bottom-3 left-3 flex items-center gap-1.5 px-2.5 py-1 rounded-md backdrop-blur-md text-[11px] font-semibold border transition-all cursor-pointer z-40 shadow-md ${
                  burnCaptions
                    ? 'bg-purple-950/85 text-purple-200 border-purple-500/60 hover:bg-purple-900/90'
                    : 'bg-black/80 text-zinc-400 border-zinc-700 hover:text-white hover:border-zinc-500'
                }`}
                title={burnCaptions ? "Burn Text is ON. Click to turn OFF burning text in video" : "Burn Text is OFF. Click to turn ON burning text in video"}
              >
                <Type className={`h-3.5 w-3.5 ${burnCaptions ? 'text-purple-400' : 'text-zinc-500'}`} />
                <span className="font-mono text-[10px] sm:text-[11px]">{burnCaptions ? 'Burn Text: ON' : 'Burn Text: OFF'}</span>
                <span className={`w-1.5 h-1.5 rounded-full ${burnCaptions ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'}`} />
              </button>

              {/* Live Timecode Overlay */}
              <div className="absolute bottom-3 right-3 px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-md text-[10px] font-mono text-zinc-300 border border-zinc-700 pointer-events-none">
                {formatTimecode(currentTime)} / {formatTimecode(duration)}
              </div>
            </div>
          </div>

          {/* Player Transport Bar */}
          <div className="h-11 sm:h-12 px-4 sm:px-6 bg-[#0f101a] border-t border-[#1e202e] flex items-center justify-between shrink-0">
            {/* Play, Step, Loop Controls */}
            <div className="flex items-center gap-2">
              <button
                onClick={togglePlay}
                className="p-1.5 sm:p-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white transition-colors cursor-pointer shadow-md"
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-0.5" />}
              </button>

              <button
                onClick={() => stepTime(-5)}
                className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white transition-colors text-xs"
                title="Rewind 5s"
              >
                -5s
              </button>
              <button
                onClick={() => stepTime(5)}
                className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white transition-colors text-xs"
                title="Forward 5s"
              >
                +5s
              </button>

              <div className="h-4 w-px bg-zinc-800 mx-1 hidden sm:block" />

              {/* Speed Switcher */}
              <div className="hidden sm:flex items-center gap-1 text-[11px] font-mono">
                {[1, 1.25, 1.5].map((speed) => (
                  <button
                    key={speed}
                    onClick={() => handleSpeedChange(speed)}
                    className={`px-1.5 py-0.5 rounded transition-colors ${
                      playbackRate === speed
                        ? 'bg-purple-950 text-purple-300 font-bold border border-purple-700/60'
                        : 'text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    {speed}x
                  </button>
                ))}
              </div>
            </div>

            {/* Right transport tools: Burn Text Quick Switch, Loop, Mute */}
            <div className="flex items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => {
                  playSoundEffect('pop')
                  setBurnCaptions(!burnCaptions)
                }}
                className={`flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg border font-bold transition-all cursor-pointer shadow-sm select-none ${
                  burnCaptions
                    ? 'bg-purple-950/90 border-purple-500 text-purple-200 hover:bg-purple-900 shadow-purple-950/50'
                    : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:text-zinc-200 hover:border-zinc-500'
                }`}
                title={burnCaptions ? "Burn Captions ON: Click to turn OFF burn text in video" : "Burn Captions OFF: Click to turn ON burn text in video"}
              >
                <Type className={`h-3.5 w-3.5 ${burnCaptions ? 'text-purple-400' : 'text-zinc-500'}`} />
                <span className="font-mono text-[11px] hidden sm:inline">{burnCaptions ? 'Burn Text: ON' : 'Burn Text: OFF'}</span>
                <span className={`w-2 h-2 rounded-full ${burnCaptions ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-600'}`} />
              </button>

              <button
                onClick={() => setIsLooping(!isLooping)}
                className={`flex items-center gap-1 text-xs px-2 py-1 rounded transition-colors ${
                  isLooping ? 'bg-purple-950/60 text-purple-300 border border-purple-800/60' : 'text-zinc-500 hover:text-zinc-300'
                }`}
                title="Loop playback"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="text-[10px] hidden sm:inline">Loop</span>
              </button>

              <button
                onClick={() => {
                  if (videoRef.current) {
                    videoRef.current.muted = !isMuted
                    setIsMuted(!isMuted)
                  }
                }}
                className={`p-1.5 rounded transition-colors ${
                  isMuted ? 'text-rose-400 bg-rose-950/50' : 'text-zinc-400 hover:text-white'
                }`}
                title={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Interactive Multi-Track Timeline & Working Space */}
          <div className="p-3 sm:p-4 bg-[#0d0e17] border-t border-[#1e202e] space-y-3 shrink-0">
            {/* TIMELINE ACTION BAR: RAZOR / SCISSOR TOOLS */}
            <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
              <div className="flex items-center gap-1.5 flex-wrap">
                {/* Play / Pause */}
                <button
                  type="button"
                  onClick={togglePlay}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white font-medium flex items-center gap-1 cursor-pointer transition-colors shadow-sm"
                  title="Play / Pause (Space)"
                >
                  {isPlaying ? <Pause className="h-3.5 w-3.5 text-purple-400" /> : <Play className="h-3.5 w-3.5 text-purple-400" />}
                  <span>{isPlaying ? 'Pause' : 'Play'}</span>
                </button>

                {/* ✂️ Split at Playhead */}
                <button
                  type="button"
                  onClick={handleSplitAtPlayhead}
                  className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold flex items-center gap-1.5 shadow cursor-pointer transition-transform transform active:scale-95"
                  title="Split video at current moving playhead line (Press S or C)"
                >
                  <Scissors className="h-3.5 w-3.5 text-amber-300" />
                  <span>Split at Playhead</span>
                </button>

                {/* [ Cut Start */}
                <button
                  type="button"
                  onClick={handleCutStartToPlayhead}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium flex items-center gap-1 cursor-pointer transition-colors"
                  title="Cut away everything before playhead (Press [ or I)"
                >
                  <span>[ Cut Start</span>
                </button>

                {/* ] Cut End */}
                <button
                  type="button"
                  onClick={handleCutEndToPlayhead}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium flex items-center gap-1 cursor-pointer transition-colors"
                  title="Cut away everything after playhead (Press ] or O)"
                >
                  <span>Cut End ]</span>
                </button>

                {/* Reset Cuts */}
                {(trimStart > 0 || trimEnd < duration || splitPoints.length > 0) && (
                  <button
                    type="button"
                    onClick={handleResetCuts}
                    className="px-2 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 text-[11px] flex items-center gap-1 cursor-pointer transition-colors"
                    title="Reset all cuts"
                  >
                    <Undo className="h-3 w-3" />
                    <span>Reset</span>
                  </button>
                )}

                {/* Burn Text Fast Toggle */}
                <button
                  type="button"
                  onClick={() => {
                    playSoundEffect('pop')
                    setBurnCaptions(!burnCaptions)
                  }}
                  className={`px-2.5 py-1.5 rounded-lg border font-medium flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm ${
                    burnCaptions
                      ? 'bg-purple-950/70 border-purple-600/60 text-purple-200 hover:bg-purple-900/80'
                      : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                  }`}
                  title={burnCaptions ? "Burn Text is ON. Click to turn OFF subtitle burning." : "Burn Text is OFF. Click to re-enable subtitle burning."}
                >
                  <Type className={`h-3.5 w-3.5 ${burnCaptions ? 'text-purple-400' : 'text-zinc-500'}`} />
                  <span>{burnCaptions ? 'Burn Text: ON' : 'Burn Text: OFF'}</span>
                  <span className={`w-2 h-2 rounded-full ${burnCaptions ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
                </button>
              </div>

              <div className="flex items-center gap-2">
                {/* 🔔 + Outro Movement */}
                <button
                  type="button"
                  onClick={() => handleAddOutroOverlay('👉 Please Like & Subscribe! 🔔', 'slide_up')}
                  className="px-2.5 py-1.5 rounded-lg bg-purple-950/80 hover:bg-purple-900 border border-purple-600/60 text-purple-200 font-bold flex items-center gap-1 cursor-pointer text-[11px] transition-all shadow-sm"
                  title="Add animated Outro at end of video"
                >
                  <Bell className="h-3 w-3 text-yellow-300 animate-bounce" />
                  <span>+ Outro</span>
                </button>

                {/* ➕ Add Caption at Playhead */}
                <button
                  type="button"
                  onClick={handleAddCaptionAtPlayhead}
                  className="px-2.5 py-1.5 rounded-lg bg-indigo-950/70 hover:bg-indigo-900/80 border border-indigo-700/50 text-indigo-300 font-medium flex items-center gap-1 cursor-pointer text-[11px] transition-colors"
                  title="Add custom caption starting at current playhead"
                >
                  <Type className="h-3 w-3 text-indigo-400" />
                  <span>+ Caption</span>
                </button>

                {/* Timecode */}
                <div className="px-2.5 py-1 rounded-lg bg-[#161726] border border-[#27293d] font-mono text-[11px] text-zinc-300 select-none">
                  <span className="text-yellow-400 font-bold">{formatTimecode(currentTime)}</span>
                  <span className="text-zinc-500"> / {formatTimecode(duration)}</span>
                </div>
              </div>
            </div>

            {/* MULTI-TRACK WORKING SPACE */}
            <div className="rounded-xl border border-[#24263a] bg-[#11121d] overflow-hidden select-none">
              {/* Timeline Header Ruler */}
              <div
                className="relative h-6 bg-[#171827] border-b border-[#24263a] cursor-pointer text-[10px] font-mono text-zinc-500 select-none"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                  seekTo(ratio * duration)
                }}
              >
                <div className="absolute inset-0 flex items-center justify-between px-3 pointer-events-none">
                  <span>00:00.0</span>
                  <span>{formatTimecode(duration * 0.25)}</span>
                  <span>{formatTimecode(duration * 0.5)}</span>
                  <span>{formatTimecode(duration * 0.75)}</span>
                  <span>{formatTimecode(duration)}</span>
                </div>
                {/* Moving Playhead Needle on Ruler */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-yellow-400 pointer-events-none z-30"
                  style={{ left: `${(currentTime / (duration || 1)) * 100}%` }}
                >
                  <div className="w-3.5 h-3.5 bg-yellow-400 rotate-45 -ml-[6px] -mt-1 shadow-md rounded-[1px]" />
                </div>
              </div>

              {/* TRACK 1: VIDEO TRACK */}
              <div
                className="relative h-12 border-b border-[#1f2133] bg-[#0c0d16] flex items-center px-1 cursor-pointer group video-track-container"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                  seekTo(ratio * duration)
                }}
              >
                {/* Track Label */}
                <div className="absolute left-1.5 top-1.5 text-[9px] font-bold text-zinc-300 uppercase tracking-wider z-20 pointer-events-none flex items-center gap-1 bg-black/70 px-1.5 py-0.5 rounded border border-zinc-800">
                  <Video className="h-2.5 w-2.5 text-purple-400" />
                  <span>Video Track</span>
                </div>

                {/* Active Video Clip Region */}
                {duration > 0 && (
                  <div
                    className="absolute top-1 bottom-1 rounded-md bg-gradient-to-r from-purple-800/70 via-indigo-700/70 to-purple-800/70 border border-purple-400 shadow flex items-center justify-between px-2.5 transition-all group/clip"
                    style={{
                      left: `${(Math.max(0, trimStart) / (duration || 1)) * 100}%`,
                      width: `${(Math.max(0.1, trimEnd - trimStart) / (duration || 1)) * 100}%`
                    }}
                  >
                    {/* Left In-Point Trim Handle */}
                    <div
                      onMouseDown={(e) => handleStartTrimDrag('start', e)}
                      onTouchStart={(e) => handleStartTrimDrag('start', e)}
                      className="absolute -left-1.5 top-0 bottom-0 w-3 bg-amber-400 hover:bg-amber-300 active:bg-amber-200 cursor-ew-resize rounded-l-md flex items-center justify-center shadow-lg z-30 pointer-events-auto"
                      title="Drag left handle to trim in-point"
                    >
                      <div className="w-0.5 h-3 bg-black/70 rounded" />
                    </div>

                    <span className="text-[10px] text-white font-semibold truncate select-none pl-20 pointer-events-none">
                      🎬 {clipTitle}
                    </span>
                    <span className="text-[9px] font-mono text-purple-200 bg-purple-950/80 px-1.5 py-0.5 rounded border border-purple-700/60 pointer-events-none">
                      {(Math.max(0, trimEnd - trimStart)).toFixed(1)}s
                    </span>

                    {/* Right Out-Point Trim Handle */}
                    <div
                      onMouseDown={(e) => handleStartTrimDrag('end', e)}
                      onTouchStart={(e) => handleStartTrimDrag('end', e)}
                      className="absolute -right-1.5 top-0 bottom-0 w-3 bg-amber-400 hover:bg-amber-300 active:bg-amber-200 cursor-ew-resize rounded-r-md flex items-center justify-center shadow-lg z-30 pointer-events-auto"
                      title="Drag right handle to trim out-point"
                    >
                      <div className="w-0.5 h-3 bg-black/70 rounded" />
                    </div>
                  </div>
                )}

                {/* Split Cut Markers */}
                {splitPoints.map((pt, idx) => (
                  <div
                    key={idx}
                    className="absolute top-0 bottom-0 w-0.5 border-r-2 border-dashed border-amber-300 pointer-events-none z-20 flex flex-col items-center justify-start"
                    style={{ left: `${(pt / (duration || 1)) * 100}%` }}
                  >
                    <span className="text-[10px] -mt-1 bg-black/80 px-0.5 rounded">✂️</span>
                  </div>
                ))}

                {/* Moving Playhead Needle on Track 1 */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-yellow-400 shadow pointer-events-none z-30"
                  style={{ left: `${(currentTime / (duration || 1)) * 100}%` }}
                />
              </div>

              {/* TRACK 2: CAPTIONS & TEXT OVERLAYS TRACK */}
              <div
                className="relative h-9 border-b border-[#1f2133] bg-[#090a12] flex items-center px-1 cursor-pointer"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                  seekTo(ratio * duration)
                }}
              >
                {/* Track Label with one-click Burn Text toggle */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    playSoundEffect('pop')
                    setBurnCaptions(!burnCaptions)
                  }}
                  className={`absolute left-1.5 top-1.5 text-[9px] font-bold uppercase tracking-wider z-20 flex items-center gap-1 px-1.5 py-0.5 rounded border transition-all cursor-pointer shadow-sm ${
                    burnCaptions
                      ? 'bg-purple-950/90 text-purple-200 border-purple-500/60 hover:bg-purple-900'
                      : 'bg-black/90 text-zinc-400 border-zinc-700 hover:text-zinc-200 line-through opacity-70'
                  }`}
                  title={burnCaptions ? "Captions burn active. Click to turn off burn text" : "Captions burn OFF. Click to turn on burn text"}
                >
                  <Type className={`h-2.5 w-2.5 ${burnCaptions ? 'text-cyan-400' : 'text-zinc-500'}`} />
                  <span>{burnCaptions ? 'Captions: ON' : 'Captions: OFF'}</span>
                  <span className={`w-1.5 h-1.5 rounded-full ${burnCaptions ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-600'}`} />
                </button>

                {/* Custom Text Overlay Blocks */}
                {customOverlays.map((ov) => {
                  const leftPct = (ov.start_time / (duration || 1)) * 100
                  const widthPct = Math.max(3, ((ov.end_time - ov.start_time) / (duration || 1)) * 100)
                  const isOutro = ov.is_outro || (ov.animation && ov.animation !== 'none')
                  return (
                    <div
                      key={ov.id}
                      onClick={(e) => {
                        e.stopPropagation()
                        seekTo(ov.start_time)
                        setSelectedOverlayId(ov.id)
                        setEditorTab('overlays')
                      }}
                      className={`absolute top-1 bottom-1 rounded border flex items-center px-2 text-[9px] truncate cursor-pointer z-10 transition-all shadow-sm ${
                        isOutro
                          ? 'bg-purple-600/40 border-purple-400 text-purple-200 hover:bg-purple-600/60'
                          : 'bg-amber-500/30 border-amber-400/80 text-amber-200 hover:bg-amber-500/50'
                      }`}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      title={`${isOutro ? '🎬 Animated Outro' : 'Text'}: "${ov.text}"`}
                    >
                      <span className="truncate">{isOutro ? '🔔' : '💬'} {ov.text}</span>
                    </div>
                  )
                })}

                {/* Moving Playhead Needle on Track 2 */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-yellow-400 shadow pointer-events-none z-30"
                  style={{ left: `${(currentTime / (duration || 1)) * 100}%` }}
                />
              </div>

              {/* TRACK 3: AUDIO & MUSIC TRACK */}
              <div
                className="relative h-8 bg-[#07080f] flex items-center px-1 cursor-pointer"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                  seekTo(ratio * duration)
                }}
              >
                <div className="absolute left-1.5 top-1 text-[9px] font-bold text-zinc-300 uppercase tracking-wider z-20 pointer-events-none flex items-center gap-1 bg-black/70 px-1.5 py-0.5 rounded border border-zinc-800">
                  <Music className="h-2.5 w-2.5 text-pink-400" />
                  <span>Audio Track ({bgMusic !== 'none' ? bgMusic : 'Original Voice'})</span>
                </div>

                {/* Audio Progress Bar */}
                <div className="w-full h-2 rounded bg-pink-950/40 border border-pink-800/30 mx-3 flex items-center px-0.5 overflow-hidden">
                  <div
                    className="h-1 bg-gradient-to-r from-pink-500 to-purple-500 rounded"
                    style={{ width: `${(currentTime / (duration || 1)) * 100}%` }}
                  />
                </div>

                {/* Moving Playhead Needle on Track 3 */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-yellow-400 shadow pointer-events-none z-30"
                  style={{ left: `${(currentTime / (duration || 1)) * 100}%` }}
                />
              </div>
            </div>

            {/* Precision Slider Handles */}
            <div className="grid grid-cols-2 gap-3 text-xs pt-1">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Trim In:</span>
                  <span className="font-mono text-purple-300 font-bold">{formatTimecode(trimStart)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, trimEnd - 0.5)}
                  step={0.1}
                  value={trimStart}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value)
                    setTrimStart(val)
                    seekTo(val)
                  }}
                  className="w-full accent-purple-500 cursor-pointer h-1.5"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Trim Out:</span>
                  <span className="font-mono text-purple-300 font-bold">{formatTimecode(trimEnd)}</span>
                </div>
                <input
                  type="range"
                  min={Math.min(duration, trimStart + 0.5)}
                  max={duration || 60}
                  step={0.1}
                  value={trimEnd}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value)
                    setTrimEnd(val)
                    seekTo(val)
                  }}
                  className="w-full accent-purple-500 cursor-pointer h-1.5"
                />
              </div>
            </div>
          </div>
        </div>

        {/* ===================================================================== */}
        {/* RIGHT COLUMN: 5-TAB MASTER EDITOR STUDIO (CLEAN, WELL-ARRANGED)       */}
        {/* ===================================================================== */}
        <div className="w-full lg:w-[460px] flex flex-col bg-[#0d0e17] shrink-0 border-t lg:border-t-0 lg:border-l border-[#1e202e] flex-1 lg:flex-initial overflow-hidden">
          {/* Tab Navigation: 5 Distinct Tabs */}
          <div className="h-12 px-2 border-b border-[#202230] bg-[#10121d] flex items-center gap-1 shrink-0 overflow-x-auto no-scrollbar">
            <button
              onClick={() => setEditorTab('transcript')}
              className={`flex-1 min-w-[76px] py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                editorTab === 'transcript'
                  ? 'bg-purple-600 text-white shadow-md'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
              }`}
            >
              <Type className="h-3.5 w-3.5" />
              <span>Captions</span>
            </button>

            <button
              onClick={() => setEditorTab('overlays')}
              className={`flex-1 min-w-[76px] py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                editorTab === 'overlays'
                  ? 'bg-purple-600 text-white shadow-md'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-yellow-400" />
              <span>Text & Stickers</span>
            </button>

            <button
              onClick={() => setEditorTab('audio')}
              className={`flex-1 min-w-[76px] py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                editorTab === 'audio'
                  ? 'bg-purple-600 text-white shadow-md'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
              }`}
            >
              <Volume2 className="h-3.5 w-3.5 text-cyan-400" />
              <span>Audio & Voice</span>
            </button>

            <button
              onClick={() => setEditorTab('styling')}
              className={`flex-1 min-w-[76px] py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                editorTab === 'styling'
                  ? 'bg-purple-600 text-white shadow-md'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>Framing</span>
            </button>

            <button
              onClick={() => setEditorTab('export')}
              className={`flex-1 min-w-[76px] py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                editorTab === 'export'
                  ? 'bg-purple-600 text-white shadow-md'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
              }`}
            >
              <Share2 className="h-3.5 w-3.5 text-pink-400" />
              <span>Export</span>
            </button>
          </div>

          {/* ================================================================= */}
          {/* TAB 1: CAPTIONS & TRANSCRIPT (AUTO-CAPTION, SYNCHRONIZED SPEECH, ERASE) */}
          {/* ================================================================= */}
          {editorTab === 'transcript' && (
            <div className="flex-1 flex flex-col p-4 overflow-hidden space-y-3">
              {/* Auto Caption Quick Action Bar */}
              <div className="p-3 rounded-xl bg-gradient-to-r from-purple-950/60 via-indigo-950/40 to-black/60 border border-purple-500/30 flex items-center justify-between shrink-0 shadow-lg">
                <div className="flex items-center gap-2.5">
                  <button
                    onClick={() => {
                      playSoundEffect('pop')
                      setBurnCaptions(true)
                      if (captionStyle === 'none') setCaptionStyle('dark_crisp')
                      if (segments.length > 0 && segments.every(s => s.erased)) {
                        setSegments(prev => prev.map(s => ({ ...s, erased: false })))
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-purple-900/40 cursor-pointer active:scale-95 transition-all"
                    title="Generate and burn kinetic synchronized auto-captions"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-yellow-300 animate-pulse" />
                    <span>⚡ Auto-Generate Captions</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePolishGrammar}
                    disabled={isPolishingGrammar || segments.length === 0}
                    className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-500 hover:to-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-emerald-950/40 cursor-pointer active:scale-95 transition-all disabled:opacity-50"
                    title="AI Grammar Polish: Fix syntax errors, capitalization, repeated words, and biblical proper nouns while preserving word timestamps"
                  >
                    {isPolishingGrammar ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-yellow-300" />
                    )}
                    <span>🪄 Polish English Grammar (AI)</span>
                  </button>
                  <div className="text-[11px] text-zinc-300">
                    <span className="text-purple-300 font-semibold">{segments.length} word cues</span> synchronized
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-zinc-400 font-medium hidden sm:inline">Burn into Video:</span>
                  <button
                    onClick={() => {
                      playSoundEffect('pop')
                      setBurnCaptions(!burnCaptions)
                    }}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      burnCaptions
                        ? 'bg-purple-600/30 border-purple-400 text-purple-200'
                        : 'bg-zinc-800/80 border-zinc-700 text-zinc-400'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${burnCaptions ? 'bg-emerald-400 animate-ping' : 'bg-zinc-500'}`} />
                    <span>{burnCaptions ? 'Auto-Caption ON' : 'Auto-Caption OFF'}</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between shrink-0">
                <div>
                  <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                    <span>Synchronized Spoken Captions</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-950 text-purple-300 border border-purple-800/50">
                      Interactive
                    </span>
                  </h4>
                  <p className="text-[11px] text-zinc-400">Click word to seek. Click ✏️ to edit or 🚫 to erase subtitle.</p>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={handleToggleEraseAllSegments}
                    className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-rose-300 text-[10px] font-semibold border border-zinc-700 transition-colors flex items-center gap-1 cursor-pointer"
                    title="Toggle erasing all subtitles from video"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{segments.length > 0 && segments.every(s => s.erased) ? 'Restore All' : 'Erase All'}</span>
                  </button>

                  <button
                    onClick={() => setIsEditingText(!isEditingText)}
                    className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px] font-semibold border border-zinc-700 transition-colors cursor-pointer"
                  >
                    {isEditingText ? 'Done' : 'Bulk Edit'}
                  </button>
                </div>
              </div>

              {/* Caption Word-Pop Styling Quick Tray */}
              <div className="p-2.5 rounded-xl bg-[#141522] border border-[#23253b] space-y-2 shrink-0">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-zinc-300">Caption Pop Style:</span>
                  <span className="text-purple-300 font-mono text-[10px]">{captionStyle}</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                  {[
                    { id: 'dark_crisp', label: '🖤 Dark Crispy', desc: 'Dark Box Crisp White' },
                    { id: 'word_white', label: '⚪ Crisp White', desc: 'Thick Dark Outline' },
                    { id: 'word_yellow', label: '🟡 1 Word Yellow', desc: 'Black Border Pop' },
                    { id: 'word_red', label: '🔴 1 Word Red', desc: 'Viral Red Glow' },
                    { id: 'phrase_purple', label: '💜 3 Words Purple', desc: 'Headline Bar' },
                    { id: 'clean_white', label: '🤍 Clean Standard', desc: 'Classic Banner' }
                  ].map((st) => (
                    <button
                      key={st.id}
                      onClick={() => setCaptionStyle(st.id)}
                      className={`p-1.5 rounded-lg border text-left transition-all cursor-pointer ${
                        captionStyle === st.id
                          ? 'bg-purple-950/80 border-purple-500 text-white font-bold'
                          : 'bg-[#0d0e17] border-[#1e202f] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <span className="block truncate font-semibold">{st.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Caption Font Size Stepper, Slider & Presets (Increase / Reduce) */}
              <div className="p-3 rounded-xl bg-[#141522] border border-[#23253b] space-y-2.5 shrink-0 shadow-sm">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Type className="h-3.5 w-3.5 text-purple-400" />
                    <span className="text-xs font-bold text-zinc-200">Caption Font Size</span>
                    <span className="text-[10px] text-zinc-400">(Increase / Reduce)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-mono font-bold text-purple-300 bg-purple-950/70 border border-purple-800/60 px-2 py-0.5 rounded-full">
                      {Math.round(fontSizeScale * 100)}% ({fontSizeScale.toFixed(1)}x)
                    </span>
                    {fontSizeScale !== 1.0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setFontSizeScale(1.0)
                          playSoundEffect('pop')
                        }}
                        className="text-[10px] text-zinc-400 hover:text-purple-300 underline cursor-pointer"
                        title="Reset to 100%"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>

                {/* Stepper Buttons and Continuous Slider */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFontSizeScale(prev => Math.max(0.5, Math.round((prev - 0.1) * 10) / 10))
                      playSoundEffect('pop')
                    }}
                    className="h-7 px-2.5 rounded-lg bg-zinc-800 hover:bg-purple-600 text-zinc-200 hover:text-white text-xs font-bold flex items-center gap-1 border border-zinc-700 hover:border-purple-500 transition-all cursor-pointer shadow-sm active:scale-95 shrink-0"
                    title="Reduce caption size (-10%)"
                  >
                    <Minus className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Smaller</span>
                  </button>

                  <input
                    type="range"
                    min={0.5}
                    max={2.5}
                    step={0.05}
                    value={fontSizeScale}
                    onChange={(e) => setFontSizeScale(parseFloat(e.target.value))}
                    className="flex-1 accent-purple-500 cursor-pointer h-2 bg-zinc-800 rounded-lg"
                    title={`Caption scale: ${Math.round(fontSizeScale * 100)}%`}
                  />

                  <button
                    type="button"
                    onClick={() => {
                      setFontSizeScale(prev => Math.min(2.5, Math.round((prev + 0.1) * 10) / 10))
                      playSoundEffect('pop')
                    }}
                    className="h-7 px-2.5 rounded-lg bg-zinc-800 hover:bg-purple-600 text-zinc-200 hover:text-white text-xs font-bold flex items-center gap-1 border border-zinc-700 hover:border-purple-500 transition-all cursor-pointer shadow-sm active:scale-95 shrink-0"
                    title="Increase caption size (+10%)"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Bigger</span>
                  </button>
                </div>

                {/* Quick Preset Buttons */}
                <div className="grid grid-cols-5 gap-1 pt-0.5 text-center font-mono">
                  {[
                    { label: '0.8x', name: 'Compact', scale: 0.8 },
                    { label: '1.0x', name: 'Normal', scale: 1.0 },
                    { label: '1.3x', name: 'Large', scale: 1.3 },
                    { label: '1.6x', name: 'Viral XL', scale: 1.6 },
                    { label: '2.0x', name: 'Mega', scale: 2.0 }
                  ].map((p) => {
                    const isSelected = Math.abs(fontSizeScale - p.scale) < 0.05
                    return (
                      <button
                        key={p.scale}
                        type="button"
                        onClick={() => {
                          setFontSizeScale(p.scale)
                          playSoundEffect('pop')
                        }}
                        className={`py-1 px-1 rounded-lg border text-[10px] font-semibold transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-purple-950/90 border-purple-500 text-purple-200 font-bold shadow-md shadow-purple-900/40'
                            : 'bg-[#0d0e17] border-[#1e202f] text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                        }`}
                        title={`${p.name} font size (${p.label})`}
                      >
                        <span className="block">{p.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Caption Movement & Alignment (Up / Down / Sideways / Center) */}
              <div className="p-3 rounded-xl bg-[#141522] border border-[#23253b] space-y-3 shrink-0 shadow-sm">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Move className="h-3.5 w-3.5 text-purple-400" />
                    <span className="text-xs font-bold text-zinc-200">Move Caption Position</span>
                    <span className="text-[10px] text-zinc-400">(Up, Down, Sideways)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-mono font-bold text-purple-300 bg-purple-950/70 border border-purple-800/60 px-2 py-0.5 rounded-full">
                      X: {textPositionX}% • Y: {textPositionY}%
                    </span>
                    {(textPositionX !== 50 || textPositionY !== 42) && (
                      <button
                        type="button"
                        onClick={() => {
                          setTextPositionX(50)
                          setTextPositionY(42)
                          playSoundEffect('pop')
                        }}
                        className="text-[10px] text-zinc-400 hover:text-purple-300 underline cursor-pointer"
                        title="Reset position to center (50%, 42%)"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>

                {/* Vertical Movement: Up / Down */}
                <div className="space-y-1.5 bg-[#0e0f19] p-2 rounded-lg border border-[#1e2030]">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-300 font-semibold flex items-center gap-1">
                      <span>↕ Vertical:</span>
                      <span className="text-purple-300 font-mono text-[10px]">
                        {textPositionY <= 25 ? 'Top' : textPositionY <= 45 ? 'Upper Chest' : textPositionY <= 60 ? 'Center' : 'Bottom'} ({textPositionY}%)
                      </span>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setTextPositionY(prev => Math.max(10, prev - 4))
                          playSoundEffect('pop')
                        }}
                        className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-purple-600 text-zinc-200 hover:text-white text-[10px] font-bold border border-zinc-700 transition-colors cursor-pointer"
                        title="Move caption higher"
                      >
                        ▲ Up
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTextPositionY(prev => Math.min(90, prev + 4))
                          playSoundEffect('pop')
                        }}
                        className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-purple-600 text-zinc-200 hover:text-white text-[10px] font-bold border border-zinc-700 transition-colors cursor-pointer"
                        title="Move caption lower"
                      >
                        ▼ Down
                      </button>
                    </div>
                  </div>

                  <input
                    type="range"
                    min={10}
                    max={90}
                    step={1}
                    value={textPositionY}
                    onChange={(e) => setTextPositionY(parseInt(e.target.value))}
                    className="w-full accent-purple-500 cursor-pointer h-1.5 bg-zinc-800 rounded"
                    title={`Vertical position: ${textPositionY}%`}
                  />

                  <div className="grid grid-cols-5 gap-1 pt-0.5 text-center font-mono">
                    {[
                      { label: 'Top', val: 20 },
                      { label: 'Chest', val: 42 },
                      { label: 'Center', val: 50 },
                      { label: 'Lower', val: 68 },
                      { label: 'Bottom', val: 82 }
                    ].map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setTextPositionY(p.val)
                          playSoundEffect('pop')
                        }}
                        className={`py-0.5 px-1 rounded text-[10px] font-semibold transition-all cursor-pointer ${
                          Math.abs(textPositionY - p.val) <= 2
                            ? 'bg-purple-950/90 border border-purple-500 text-purple-200 font-bold'
                            : 'bg-[#141522] border border-[#23253b] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Horizontal Movement: Sideways & Center */}
                <div className="space-y-1.5 bg-[#0e0f19] p-2 rounded-lg border border-[#1e2030]">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-300 font-semibold flex items-center gap-1">
                      <span>↔ Sideways:</span>
                      <span className="text-purple-300 font-mono text-[10px]">
                        {textPositionX <= 35 ? 'Left' : textPositionX >= 65 ? 'Right' : 'Center'} ({textPositionX}%)
                      </span>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setTextPositionX(prev => Math.max(12, prev - 4))
                          playSoundEffect('pop')
                        }}
                        className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-purple-600 text-zinc-200 hover:text-white text-[10px] font-bold border border-zinc-700 transition-colors cursor-pointer"
                        title="Move caption left"
                      >
                        ◀ Left
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTextPositionX(50)
                          playSoundEffect('pop')
                        }}
                        className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-purple-600 text-zinc-200 hover:text-white text-[10px] font-bold border border-zinc-700 transition-colors cursor-pointer"
                        title="Center sideways"
                      >
                        ⌖ Center
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTextPositionX(prev => Math.min(88, prev + 4))
                          playSoundEffect('pop')
                        }}
                        className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-purple-600 text-zinc-200 hover:text-white text-[10px] font-bold border border-zinc-700 transition-colors cursor-pointer"
                        title="Move caption right"
                      >
                        ▶ Right
                      </button>
                    </div>
                  </div>

                  <input
                    type="range"
                    min={15}
                    max={85}
                    step={1}
                    value={textPositionX}
                    onChange={(e) => setTextPositionX(parseInt(e.target.value))}
                    className="w-full accent-purple-500 cursor-pointer h-1.5 bg-zinc-800 rounded"
                    title={`Horizontal sideways position: ${textPositionX}%`}
                  />

                  <div className="grid grid-cols-3 gap-1 pt-0.5 text-center font-mono">
                    {[
                      { label: 'Left (22%)', val: 22 },
                      { label: 'Center (50%)', val: 50 },
                      { label: 'Right (78%)', val: 78 }
                    ].map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setTextPositionX(p.val)
                          playSoundEffect('pop')
                        }}
                        className={`py-0.5 px-1 rounded text-[10px] font-semibold transition-all cursor-pointer ${
                          Math.abs(textPositionX - p.val) <= 2
                            ? 'bg-purple-950/90 border border-purple-500 text-purple-200 font-bold'
                            : 'bg-[#141522] border border-[#23253b] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="text-[10px] text-zinc-500 flex items-center gap-1 pt-0.5">
                  <span className="text-purple-400 font-bold">💡 Tip:</span>
                  <span>You can also click and drag the caption directly anywhere on the video screen!</span>
                </div>
              </div>

              {/* Inline Bulk Text Editor */}
              {isEditingText && (
                <div className="p-3 rounded-xl bg-[#141522] border border-purple-500/40 space-y-2 shrink-0">
                  <label className="text-[11px] text-purple-300 font-semibold block">
                    Bulk Spoken Transcript Editor:
                  </label>
                  <textarea
                    rows={4}
                    value={editedFullText}
                    onChange={(e) => setEditedFullText(e.target.value)}
                    className="w-full bg-[#0a0a0f] border border-zinc-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-purple-400 font-sans"
                    placeholder="Edit clip text..."
                  />
                  <div className="flex justify-end">
                    <button
                      onClick={() => setIsEditingText(false)}
                      className="px-3 py-1 rounded-md bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold cursor-pointer"
                    >
                      Apply Bulk Text
                    </button>
                  </div>
                </div>
              )}

              {/* Scrollable Synchronized Transcript Stream */}
              <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 custom-scrollbar">
                {isLoadingTranscript ? (
                  <div className="p-8 text-center text-zinc-500 text-xs">
                    <RefreshCw className="h-5 w-5 animate-spin m-auto mb-2 text-purple-400" />
                    <span>Loading synchronized word timestamps...</span>
                  </div>
                ) : segments.length > 0 ? (
                  segments.map((seg) => {
                    const activeSeg = isSegmentActive(seg.start, seg.end)
                    const isInlineEditing = editingSegmentId === seg.id

                    return (
                      <div
                        key={seg.id}
                        className={`p-3 rounded-xl border transition-all ${
                          seg.erased
                            ? 'bg-rose-950/20 border-rose-900/40 opacity-75'
                            : activeSeg
                            ? 'bg-purple-950/40 border-purple-500/70 shadow-lg ring-1 ring-purple-500/30'
                            : 'bg-[#12131f] border-[#222436] hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px] font-mono mb-1.5">
                          <div className="flex items-center gap-2">
                            <span className={`font-bold ${activeSeg ? 'text-purple-300' : 'text-zinc-500'}`}>
                              [{formatTimecode(seg.start)} &rarr; {formatTimecode(seg.end)}]
                            </span>
                            {seg.erased ? (
                              <span className="px-1.5 py-0.2 rounded bg-rose-950 text-rose-300 border border-rose-800 text-[9px] font-bold">
                                🚫 Erased from video
                              </span>
                            ) : activeSeg ? (
                              <span className="px-1.5 py-0.2 rounded bg-purple-600 text-white font-sans text-[9px] uppercase font-bold animate-pulse">
                                Active
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-1 font-sans">
                            <button
                              onClick={() => {
                                if (isInlineEditing) handleSaveSegmentEdit(seg.id)
                                else handleStartEditSegment(seg)
                              }}
                              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white transition-colors cursor-pointer"
                              title={isInlineEditing ? 'Save text' : 'Edit subtitle line'}
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>

                            <button
                              onClick={() => handleToggleEraseSegment(seg.id)}
                              className={`p-1 rounded hover:bg-zinc-800 transition-colors cursor-pointer ${
                                seg.erased ? 'text-rose-400 hover:text-rose-200' : 'text-zinc-400 hover:text-rose-400'
                              }`}
                              title={seg.erased ? 'Restore subtitle' : 'Erase subtitle line from video'}
                            >
                              {seg.erased ? <Undo className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </div>

                        {isInlineEditing ? (
                          <div className="space-y-2 pt-1">
                            <input
                              type="text"
                              value={editingSegmentText}
                              onChange={(e) => setEditingSegmentText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveSegmentEdit(seg.id)
                                if (e.key === 'Escape') handleCancelSegmentEdit()
                              }}
                              autoFocus
                              className="w-full bg-[#0a0a0f] border border-purple-500/60 rounded px-2.5 py-1 text-xs text-white focus:outline-none"
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                onClick={handleCancelSegmentEdit}
                                className="px-2 py-0.5 rounded text-[10px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                onClick={() => handleSaveSegmentEdit(seg.id)}
                                className="px-2.5 py-0.5 rounded bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-bold cursor-pointer"
                              >
                                Save Text
                              </button>
                            </div>
                          </div>
                        ) : seg.erased ? (
                          <p className="line-through text-zinc-500 italic text-xs cursor-pointer" onClick={() => seekTo(seg.start)}>
                            {seg.text}
                          </p>
                        ) : (
                          <div
                            className="flex flex-wrap gap-1 leading-relaxed text-xs cursor-pointer"
                            onClick={() => seekTo(seg.start)}
                          >
                            {seg.words && seg.words.length > 0 ? (
                              seg.words.map((w, wIdx) => {
                                const activeWord = isWordActive(w.start, w.end)
                                return (
                                  <span
                                    key={wIdx}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      seekTo(w.start)
                                    }}
                                    className={`px-1 py-0.5 rounded transition-all ${
                                      activeWord
                                        ? 'bg-yellow-400 text-black font-extrabold shadow-sm scale-110'
                                        : 'text-zinc-200 hover:bg-zinc-800'
                                    }`}
                                  >
                                    {w.word}
                                  </span>
                                )
                              })
                            ) : (
                              <span className="text-zinc-200">{seg.text}</span>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })
                ) : (
                  <div className="p-6 rounded-xl bg-[#12131f] border border-[#222436] text-center space-y-2">
                    <p className="text-xs text-zinc-400">Speech transcript:</p>
                    <p className="text-xs text-purple-200 font-medium italic">
                      "{editedFullText || clip.title}"
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 2: CUSTOM TEXT OVERLAYS & VIRAL STICKERS                       */}
          {/* ================================================================= */}
          {editorTab === 'overlays' && (
            <div className="flex-1 flex flex-col p-4 overflow-hidden space-y-3">
              {/* Header & Add Button */}
              <div className="space-y-2 shrink-0">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-yellow-400" />
                      <span>Text Overlays & Viral Stickers</span>
                    </h4>
                    <p className="text-[11px] text-zinc-400">Burn custom hooks, callouts & reaction stickers into MP4.</p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleAddOutroOverlay('👉 Please Like & Subscribe! 🔔', 'slide_up')}
                      className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold flex items-center gap-1 shadow-md transition-all cursor-pointer"
                      title="Add moving outro at the end of video"
                    >
                      <Bell className="h-3.5 w-3.5 text-yellow-300" />
                      <span>+ Outro</span>
                    </button>
                    <button
                      onClick={() => handleAddCustomOverlay('VIRAL HOOK 🔥', 25)}
                      className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium flex items-center gap-1 border border-zinc-700 transition-all cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Text</span>
                    </button>
                  </div>
                </div>

                {/* 🎬 Animated Outro Movement & Presets */}
                <div className="p-3 rounded-xl bg-gradient-to-br from-[#1a172c] to-[#121324] border border-purple-900/50 space-y-2 shadow-inner">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-purple-200 uppercase tracking-wider flex items-center gap-1.5">
                      <Bell className="h-3.5 w-3.5 text-yellow-400" />
                      <span>Animated Outros & CTAs</span>
                    </span>
                    <span className="text-[10px] text-purple-300 bg-purple-950/80 px-1.5 py-0.5 rounded font-mono border border-purple-800/60">
                      Auto-Timed End
                    </span>
                  </div>

                  <p className="text-[11px] text-zinc-400">
                    One-click add animated 'Like & Subscribe' outro to the end of your video:
                  </p>

                  <div className="grid grid-cols-2 gap-1.5">
                    {[
                      { txt: '👉 Please Like & Subscribe! 🔔', anim: 'slide_up' as const, label: 'Slide Up Sub' },
                      { txt: 'Follow for More! 🔥', anim: 'bounce' as const, label: 'Bounce Follow' },
                      { txt: 'Share & Comment 👇', anim: 'pulse' as const, label: 'Pulse Share' },
                      { txt: 'Double Tap to Like ❤️', anim: 'wiggle' as const, label: 'Wiggle Like' },
                      { txt: 'Save this Video 📌', anim: 'glow' as const, label: 'Neon Glow Save' },
                      { txt: 'Turn On Bell 🔔', anim: 'marquee' as const, label: 'Marquee Bell' }
                    ].map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => handleAddOutroOverlay(p.txt, p.anim)}
                        className="p-1.5 rounded-lg bg-[#0e0f1b] hover:bg-purple-900/50 border border-purple-800/40 hover:border-purple-400 text-left text-[11px] font-medium text-zinc-200 transition-all cursor-pointer flex items-center justify-between group"
                      >
                        <span className="truncate group-hover:text-yellow-300 transition-colors">{p.label}</span>
                        <span className="text-[9px] text-purple-400 font-mono shrink-0 uppercase">{p.anim}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Viral Reaction Stickers Picker */}
                <div className="p-2.5 rounded-xl bg-[#141522] border border-[#23253a] space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-zinc-300 uppercase tracking-wider flex items-center gap-1">
                      <Smile className="h-3 w-3 text-yellow-400" />
                      <span>Click to Add Sticker</span>
                    </span>
                    <span className="text-[10px] text-zinc-500">Auto-Burned</span>
                  </div>
                  <div className="grid grid-cols-8 gap-1.5">
                    {VIRAL_STICKERS.map((stk) => (
                      <button
                        key={stk.emoji}
                        onClick={() => handleAddSticker(stk.emoji)}
                        className="h-8 rounded-lg bg-[#0e0f17] hover:bg-purple-900/60 border border-[#25273c] hover:border-purple-500 text-base flex items-center justify-center transition-all transform hover:scale-110 cursor-pointer shadow-sm"
                        title={`Add ${stk.label} sticker`}
                      >
                        <span>{stk.emoji}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quick Hook Presets */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-[10px] font-mono no-scrollbar">
                  <span className="text-zinc-500 shrink-0">Hooks:</span>
                  {[
                    { txt: 'WAIT FOR IT 😱', y: 18 },
                    { txt: 'KEY TAKEAWAY 💡', y: 22 },
                    { txt: 'WATCH TILL END 👀', y: 18 },
                    { txt: 'SUBSCRIBE FOR MORE 👇', y: 82 }
                  ].map((hk) => (
                    <button
                      key={hk.txt}
                      onClick={() => handleAddCustomOverlay(hk.txt, hk.y)}
                      className="px-2 py-0.5 rounded bg-[#171827] hover:bg-purple-950 hover:text-purple-300 text-zinc-300 border border-[#282a40] shrink-0 cursor-pointer"
                    >
                      {hk.txt}
                    </button>
                  ))}
                </div>
              </div>

              {/* Overlays List */}
              <div className="flex-1 overflow-y-auto space-y-3 pr-1 custom-scrollbar">
                {customOverlays.length === 0 ? (
                  <div className="p-8 rounded-xl bg-[#12131f] border border-[#222436] text-center space-y-2">
                    <Type className="h-8 w-8 text-purple-400/60 mx-auto animate-pulse" />
                    <p className="text-xs text-zinc-300 font-semibold">No text or stickers placed yet.</p>
                    <p className="text-[11px] text-zinc-500">
                      Click a sticker above or 'Add Text' to place headlines and reaction emojis anywhere on your video.
                    </p>
                  </div>
                ) : (
                  customOverlays.map((overlay, index) => {
                    const isSelected = selectedOverlayId === overlay.id
                    return (
                      <div
                        key={overlay.id}
                        className={`p-3 rounded-xl border transition-all space-y-2.5 ${
                          overlay.erased
                            ? 'bg-rose-950/20 border-rose-900/40 opacity-75'
                            : isSelected
                            ? 'bg-[#151728] border-purple-500/80 shadow-lg ring-1 ring-purple-500/30'
                            : 'bg-[#12131f] border-[#222436]'
                        }`}
                        onClick={() => setSelectedOverlayId(overlay.id)}
                      >
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-white">Item #{index + 1}</span>
                            {overlay.erased ? (
                              <span className="text-[9px] px-1.5 py-0.2 rounded bg-rose-950 text-rose-300 border border-rose-800 font-bold">
                                🚫 Erased
                              </span>
                            ) : (
                              <span className="text-[9px] px-1.5 py-0.2 rounded bg-purple-950 text-purple-300 border border-purple-800">
                                {overlay.position_y}% Y
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                handleToggleEraseOverlay(overlay.id)
                              }}
                              className={`p-1 rounded hover:bg-zinc-800 transition-colors cursor-pointer ${
                                overlay.erased ? 'text-rose-400 hover:text-white' : 'text-zinc-400 hover:text-rose-400'
                              }`}
                              title={overlay.erased ? 'Restore into video' : 'Erase from video'}
                            >
                              {overlay.erased ? <Undo className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                            </button>

                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                handleDeleteOverlay(overlay.id)
                              }}
                              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-rose-400 transition-colors cursor-pointer"
                              title="Delete overlay"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Editable Content */}
                        <input
                          type="text"
                          value={overlay.text}
                          onChange={(e) => handleUpdateOverlay(overlay.id, { text: e.target.value })}
                          className="w-full bg-[#0a0a0f] border border-zinc-700 focus:border-purple-500 rounded-lg px-2.5 py-1 text-xs text-white font-bold"
                          placeholder="Type overlay text or emoji..."
                        />

                        {/* Animation / Movement Picker */}
                        <div className="space-y-1 p-2 rounded-lg bg-[#0b0c14] border border-[#1e202f]">
                          <div className="flex items-center justify-between text-[10px]">
                            <span className="font-semibold text-zinc-300 flex items-center gap-1">
                              <Sparkles className="h-3 w-3 text-yellow-400" />
                              <span>Text Movement / Animation</span>
                            </span>
                            <span className="font-mono text-purple-300 uppercase font-bold text-[9px]">
                              {overlay.animation || 'none'}
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-1 pt-0.5">
                            {[
                              { id: 'none', label: 'Static' },
                              { id: 'slide_up', label: 'Slide Up' },
                              { id: 'bounce', label: 'Bounce' },
                              { id: 'pulse', label: 'Pulse' },
                              { id: 'glow', label: 'Glow' },
                              { id: 'wiggle', label: 'Wiggle' },
                              { id: 'marquee', label: 'Marquee' }
                            ].map((a) => (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => handleUpdateOverlay(overlay.id, { animation: a.id as any })}
                                className={`px-1.5 py-1 rounded text-[10px] font-medium transition-all cursor-pointer truncate text-center ${
                                  (overlay.animation || 'none') === a.id
                                    ? 'bg-purple-600 text-white font-bold ring-1 ring-purple-400'
                                    : 'bg-[#141525] text-zinc-400 hover:text-zinc-200 hover:bg-[#1e2036]'
                                }`}
                              >
                                {a.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Move Position (Y) Slider & Quick Jump Buttons */}
                        <div className="space-y-1 p-2 rounded-lg bg-[#0b0c14] border border-[#1e202f]">
                          <div className="flex items-center justify-between text-[10px]">
                            <span className="font-semibold text-zinc-300 flex items-center gap-1">
                              <Move className="h-3 w-3 text-purple-400" />
                              <span>Move Vertical Position (Y)</span>
                            </span>
                            <span className="font-mono text-purple-300 font-bold">{overlay.position_y}%</span>
                          </div>
                          <input
                            type="range"
                            min={5}
                            max={95}
                            step={1}
                            value={overlay.position_y}
                            onChange={(e) => handleUpdateOverlay(overlay.id, { position_y: parseInt(e.target.value) })}
                            className="w-full accent-purple-500 cursor-pointer h-1.5"
                          />
                          <div className="flex items-center justify-between gap-1 pt-1 text-[10px]">
                            {[
                              { label: 'Top (15%)', y: 15 },
                              { label: 'Center (50%)', y: 50 },
                              { label: 'Lower 3rd (70%)', y: 70 },
                              { label: 'Outro (80%)', y: 80 }
                            ].map((pos) => (
                              <button
                                key={pos.label}
                                type="button"
                                onClick={() => handleUpdateOverlay(overlay.id, { position_y: pos.y })}
                                className={`px-1.5 py-0.5 rounded text-[9px] cursor-pointer transition-colors ${
                                  overlay.position_y === pos.y
                                    ? 'bg-purple-900 text-purple-200 border border-purple-600 font-bold'
                                    : 'bg-[#151624] text-zinc-400 hover:text-white'
                                }`}
                              >
                                {pos.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Horizontal Alignment */}
                        <div className="p-2 rounded-lg bg-[#0b0c14] border border-[#1e202f] flex items-center justify-between text-[10px]">
                          <span className="text-zinc-300 font-semibold">Align X:</span>
                          <div className="flex items-center gap-1">
                            {[
                              { id: 'left', label: 'Left' },
                              { id: 'center', label: 'Center' },
                              { id: 'right', label: 'Right' }
                            ].map((align) => (
                              <button
                                key={align.id}
                                type="button"
                                onClick={() => handleUpdateOverlay(overlay.id, { position_x: align.id as any })}
                                className={`px-2 py-0.5 rounded text-[10px] cursor-pointer transition-colors ${
                                  (overlay.position_x || 'center') === align.id
                                    ? 'bg-purple-600 text-white font-bold'
                                    : 'bg-[#151624] text-zinc-400 hover:text-white'
                                }`}
                              >
                                {align.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Timing & Outro Duration Sync */}
                        <div className="p-2 rounded-lg bg-[#0b0c14] border border-[#1e202f] space-y-1.5 text-[10px]">
                          <div className="flex items-center justify-between">
                            <span className="text-zinc-300 font-semibold flex items-center gap-1">
                              <Clock className="h-3 w-3 text-cyan-400" />
                              <span>Timing & Outro Duration</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const outroDur = 4.5
                                const start = Math.max(0, duration - outroDur)
                                handleUpdateOverlay(overlay.id, {
                                  start_time: Math.round(start * 10) / 10,
                                  end_time: Math.round(duration * 10) / 10,
                                  position_y: 80,
                                  is_outro: true,
                                  animation: overlay.animation || 'slide_up'
                                })
                                showToast('🎬 Set as Outro (last 4.5s)')
                              }}
                              className="text-[9px] px-1.5 py-0.5 rounded bg-purple-900/80 hover:bg-purple-800 text-purple-200 border border-purple-700 font-semibold cursor-pointer transition-colors"
                            >
                              🎬 Snap to Outro (End)
                            </button>
                          </div>
                          <div className="grid grid-cols-2 gap-2 font-mono">
                            <div>
                              <span className="text-zinc-500 text-[9px]">Start (s):</span>
                              <input
                                type="number"
                                step="0.5"
                                min="0"
                                max={duration}
                                value={overlay.start_time}
                                onChange={(e) => handleUpdateOverlay(overlay.id, { start_time: parseFloat(e.target.value) || 0 })}
                                className="w-full bg-[#151625] border border-zinc-700 rounded px-1.5 py-0.5 text-white text-xs"
                              />
                            </div>
                            <div>
                              <span className="text-zinc-500 text-[9px]">End (s):</span>
                              <input
                                type="number"
                                step="0.5"
                                min="0"
                                max={duration}
                                value={overlay.end_time}
                                onChange={(e) => handleUpdateOverlay(overlay.id, { end_time: parseFloat(e.target.value) || duration })}
                                className="w-full bg-[#151625] border border-zinc-700 rounded px-1.5 py-0.5 text-white text-xs"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Size (Scale) Slider & Color Picker */}
                        <div className="grid grid-cols-2 gap-2">
                          <div className="p-2 rounded-lg bg-[#0b0c14] border border-[#1e202f] space-y-1">
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="text-zinc-300 font-semibold flex items-center gap-1">
                                <ZoomIn className="h-3 w-3 text-purple-400" />
                                <span>Size</span>
                              </span>
                              <span className="font-mono text-purple-300 font-bold">{overlay.font_size}px</span>
                            </div>
                            <input
                              type="range"
                              min={20}
                              max={90}
                              step={2}
                              value={overlay.font_size}
                              onChange={(e) => handleUpdateOverlay(overlay.id, { font_size: parseInt(e.target.value) })}
                              className="w-full accent-purple-500 cursor-pointer h-1.5"
                            />
                          </div>

                          <div className="p-2 rounded-lg bg-[#0b0c14] border border-[#1e202f] flex flex-col justify-between">
                            <span className="text-[10px] text-zinc-400 font-semibold">Text Color:</span>
                            <div className="flex items-center gap-1 pt-1">
                              {[
                                { id: 'yellow', bg: 'bg-yellow-400' },
                                { id: 'white', bg: 'bg-white' },
                                { id: 'red', bg: 'bg-red-500' },
                                { id: 'cyan', bg: 'bg-cyan-400' },
                                { id: 'purple', bg: 'bg-purple-400' },
                                { id: 'green', bg: 'bg-emerald-400' }
                              ].map((c) => (
                                <button
                                  key={c.id}
                                  onClick={() => handleUpdateOverlay(overlay.id, { color: c.id as any })}
                                  className={`h-3.5 w-3.5 rounded-full ${c.bg} transition-all cursor-pointer ${
                                    overlay.color === c.id ? 'ring-2 ring-purple-400 scale-110' : 'opacity-70 hover:opacity-100'
                                  }`}
                                  title={c.id}
                                />
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 3: AUDIO & VOICE (VOLUME, AI SILENCE, VOICEOVER, BGM & SFX)   */}
          {/* ================================================================= */}
          {editorTab === 'audio' && (
            <div className="flex-1 p-4 overflow-y-auto space-y-4 custom-scrollbar">
              <div>
                <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Volume2 className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Audio Studio & Voice Enhancement</span>
                </h4>
                <p className="text-[11px] text-zinc-400">Master audio levels, eliminate dead air pauses, and add voiceovers.</p>
              </div>

              {/* Volume Adjustment Slider */}
              <div className="p-3.5 rounded-xl bg-[#12131f] border border-[#222436] space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                    <Volume2 className="h-3.5 w-3.5 text-purple-400" />
                    <span>Clip Volume Adjustment</span>
                  </label>
                  <span className="text-xs font-mono text-purple-300 font-bold">{volumeLevel}%</span>
                </div>

                <input
                  type="range"
                  min={0}
                  max={200}
                  step={5}
                  value={volumeLevel}
                  onChange={(e) => setVolumeLevel(parseInt(e.target.value))}
                  className="w-full accent-purple-500 cursor-pointer h-1.5"
                />

                <div className="grid grid-cols-4 gap-1.5 pt-1 text-[10px] font-mono">
                  {[50, 100, 150, 200].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setVolumeLevel(v)}
                      className={`py-1 rounded text-center transition-colors cursor-pointer ${
                        volumeLevel === v
                          ? 'bg-purple-950 text-purple-300 border border-purple-700 font-bold'
                          : 'bg-[#0d0e17] text-zinc-400 hover:text-white border border-[#1e202e]'
                      }`}
                    >
                      {v}%
                    </button>
                  ))}
                </div>
              </div>

              {/* Vocal Clarity Normalizer & AI Silence Remover */}
              <div className="grid grid-cols-2 gap-2">
                {/* Vocal Boost (Loudnorm) */}
                <div
                  onClick={() => setVocalBoost(!vocalBoost)}
                  className={`p-3 rounded-xl border transition-all cursor-pointer space-y-1 ${
                    vocalBoost
                      ? 'bg-purple-950/40 border-purple-500 text-white'
                      : 'bg-[#12131f] border-[#222436] text-zinc-400'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold flex items-center gap-1">
                      <Zap className="h-3.5 w-3.5 text-amber-400" />
                      <span>Vocal Clarity</span>
                    </span>
                    <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${vocalBoost ? 'bg-purple-600 text-white' : 'bg-zinc-800 text-zinc-500'}`}>
                      {vocalBoost ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <p className="text-[10px] text-zinc-400 leading-tight">
                    Levels vocal dynamics with broadcast Loudnorm.
                  </p>
                </div>

                {/* AI Silence Remover */}
                <div
                  onClick={() => setRemoveSilence(!removeSilence)}
                  className={`p-3 rounded-xl border transition-all cursor-pointer space-y-1 ${
                    removeSilence
                      ? 'bg-purple-950/40 border-purple-500 text-white'
                      : 'bg-[#12131f] border-[#222436] text-zinc-400'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold flex items-center gap-1">
                      <Scissors className="h-3.5 w-3.5 text-pink-400" />
                      <span>AI Silence Cut</span>
                    </span>
                    <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${removeSilence ? 'bg-purple-600 text-white' : 'bg-zinc-800 text-zinc-500'}`}>
                      {removeSilence ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <p className="text-[10px] text-zinc-400 leading-tight">
                    Removes dead air & pauses &gt; 0.5s for fast viral retention.
                  </p>
                </div>
              </div>

              {/* AI Voiceover & Microphone Recording */}
              <div className="p-3.5 rounded-xl bg-[#12131f] border border-[#222436] space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                    <Mic className="h-3.5 w-3.5 text-cyan-400" />
                    <span>AI Voiceover & Voice Recording</span>
                  </label>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-800">
                    Voice Studio
                  </span>
                </div>

                {/* AI Text-to-Speech Preview */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>AI Voiceover Script:</span>
                    <button
                      onClick={handlePreviewTts}
                      className="text-xs text-cyan-400 hover:text-cyan-300 font-bold flex items-center gap-1 cursor-pointer"
                    >
                      {isSpeakingTts ? '⏹️ Stop Speaking' : '🔊 Listen AI Preview'}
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={ttsScript}
                    onChange={(e) => setTtsScript(e.target.value)}
                    placeholder="Enter short hook script for AI voiceover..."
                    className="w-full bg-[#0a0a0f] border border-zinc-700 focus:border-cyan-500 rounded-lg p-2 text-xs text-white"
                  />
                </div>

                {/* User Voiceover Mic Recorder */}
                <div className="flex items-center justify-between pt-2 border-t border-[#1e202f]">
                  <div>
                    <span className="text-xs font-semibold text-zinc-300 block">Record Your Voice</span>
                    <span className="text-[10px] text-zinc-500">Record custom intro or reaction</span>
                  </div>
                  <button
                    onClick={handleToggleMicRecord}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                      isRecordingMic
                        ? 'bg-rose-600 text-white animate-pulse'
                        : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700'
                    }`}
                  >
                    {isRecordingMic ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5 text-rose-400" />}
                    <span>{isRecordingMic ? 'Stop Recording' : 'Record Mic'}</span>
                  </button>
                </div>

                {recordedMicUrl && (
                  <div className="p-2 rounded-lg bg-[#0b0c14] border border-zinc-800 flex items-center justify-between">
                    <span className="text-[11px] text-emerald-400 font-semibold">🎙️ Mic Audio Recorded</span>
                    <audio src={recordedMicUrl} controls className="h-7 w-48" />
                  </div>
                )}
              </div>

              {/* Background Music Selector & Volume */}
              <div className="p-3.5 rounded-xl bg-[#12131f] border border-[#222436] space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                    <Music className="h-3.5 w-3.5 text-pink-400" />
                    <span>Background Music (BGM)</span>
                  </label>
                  <span className="text-[10px] font-mono text-zinc-400">Volume: {bgMusicVolume}%</span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                  {[
                    { id: 'none', label: '🔇 None' },
                    { id: 'lofi', label: '☕ Lo-Fi Chill' },
                    { id: 'energetic', label: '⚡ Upbeat Viral' },
                    { id: 'suspense', label: '🎬 Cinematic' },
                    { id: 'phonk', label: '🏎️ Phonk Drift' }
                  ].map((bg) => (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => setBgMusic(bg.id)}
                      className={`p-2 rounded-lg border text-center transition-all cursor-pointer ${
                        bgMusic === bg.id
                          ? 'bg-purple-950/80 border-purple-500 text-white font-bold'
                          : 'bg-[#0d0e17] border-[#1e202f] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <span>{bg.label}</span>
                    </button>
                  ))}
                </div>

                {bgMusic !== 'none' && (
                  <div className="space-y-1 pt-1">
                    <input
                      type="range"
                      min={5}
                      max={80}
                      step={5}
                      value={bgMusicVolume}
                      onChange={(e) => setBgMusicVolume(parseInt(e.target.value))}
                      className="w-full accent-pink-500 cursor-pointer h-1.5"
                    />
                  </div>
                )}
              </div>

              {/* Sound Effects (SFX) Trigger Pads */}
              <div className="p-3.5 rounded-xl bg-[#12131f] border border-[#222436] space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-yellow-400" />
                    <span>Sound Effects (SFX) Test Pads</span>
                  </label>
                  <span className="text-[10px] text-zinc-500">Instant Preview</span>
                </div>

                <div className="grid grid-cols-4 gap-2 text-xs">
                  {[
                    { id: 'whoosh', label: '💨 Whoosh' },
                    { id: 'bell', label: '🔔 Bell' },
                    { id: 'pop', label: '🫧 Pop' },
                    { id: 'camera', label: '📸 Camera' }
                  ].map((sfx) => (
                    <button
                      key={sfx.id}
                      onClick={() => playSoundEffect(sfx.id as any)}
                      className="p-2 rounded-lg bg-[#0e0f17] hover:bg-purple-900/60 border border-[#222436] hover:border-purple-500 text-zinc-200 hover:text-white transition-all text-center cursor-pointer shadow-sm active:scale-95"
                    >
                      <span className="block text-[11px] font-semibold">{sfx.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 4: FRAMING, ASPECT RATIO, BLUR BG & CUT TRANSITIONS           */}
          {/* ================================================================= */}
          {editorTab === 'styling' && (
            <div className="flex-1 p-4 overflow-y-auto space-y-4 custom-scrollbar">
              {/* Aspect Ratio Selector */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-zinc-200 flex items-center justify-between">
                  <span>Aspect Ratio</span>
                  <span className="text-[10px] text-purple-400 font-mono">Multi-Platform</span>
                </label>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setAspectRatio('9:16')}
                    className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                      aspectRatio === '9:16'
                        ? 'bg-purple-950/60 border-purple-500 text-white font-bold shadow-md'
                        : 'bg-[#12131f] border-[#222436] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span className="block text-sm mb-0.5">📱 9:16</span>
                    <span className="text-[9px] text-zinc-400 block">TikTok / Reels / Shorts</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAspectRatio('1:1')}
                    className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                      aspectRatio === '1:1'
                        ? 'bg-purple-950/60 border-purple-500 text-white font-bold shadow-md'
                        : 'bg-[#12131f] border-[#222436] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span className="block text-sm mb-0.5">🔳 1:1</span>
                    <span className="text-[9px] text-zinc-400 block">Instagram Feed</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAspectRatio('16:9')}
                    className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                      aspectRatio === '16:9'
                        ? 'bg-purple-950/60 border-purple-500 text-white font-bold shadow-md'
                        : 'bg-[#12131f] border-[#222436] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span className="block text-sm mb-0.5">🖥️ 16:9</span>
                    <span className="text-[9px] text-zinc-400 block">YouTube / X</span>
                  </button>
                </div>
              </div>

              {/* Framing & Background Removal / Dynamic Blur */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-zinc-200">Framing & Background</label>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setFramingMode('smart_face')}
                    className={`p-2 rounded-lg border text-center transition-all cursor-pointer ${
                      framingMode === 'smart_face'
                        ? 'bg-purple-950/60 border-purple-500 text-purple-200 font-bold'
                        : 'bg-[#12131f] border-[#222436] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span className="block font-semibold">🎯 Face-Track</span>
                    <span className="text-[9px] text-zinc-500">Auto Center</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFramingMode('blur')}
                    className={`p-2 rounded-lg border text-center transition-all cursor-pointer ${
                      framingMode === 'blur'
                        ? 'bg-purple-950/60 border-purple-500 text-purple-200 font-bold'
                        : 'bg-[#12131f] border-[#222436] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span className="block font-semibold">🌫️ Blur BG</span>
                    <span className="text-[9px] text-zinc-500">Dynamic Backdrop</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFramingMode('crop')}
                    className={`p-2 rounded-lg border text-center transition-all cursor-pointer ${
                      framingMode === 'crop'
                        ? 'bg-purple-950/60 border-purple-500 text-purple-200 font-bold'
                        : 'bg-[#12131f] border-[#222436] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span className="block font-semibold">🔲 Center Crop</span>
                    <span className="text-[9px] text-zinc-500">Full Fill</span>
                  </button>
                </div>
              </div>

              {/* Horizontal Face Framing & Positioning */}
              {aspectRatio === '9:16' && (
                <div className="space-y-3 p-3.5 rounded-xl bg-[#12131f] border border-[#222436] shadow-sm">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold text-zinc-200 block">Speaker Framing (Horizontal)</span>
                      <span className="text-[10px] text-zinc-400">Position speaker face inside 9:16 frame</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                        framingMode === 'smart_face' && !hasManualCropped
                          ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700'
                          : 'bg-purple-950/70 text-purple-300 border-purple-800'
                      }`}>
                        {framingMode === 'smart_face' && !hasManualCropped ? '🤖 AI Auto-Track' : 'Manual'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-purple-950/70 text-purple-300 border border-purple-800">
                        {videoCropX}%
                      </span>
                    </div>
                  </div>

                  {/* Auto Detect Button */}
                  <button
                    type="button"
                    onClick={() => {
                      setFramingMode('smart_face')
                      setHasManualCropped(false)
                      handleDetectSpeakerFace()
                    }}
                    disabled={isAutoDetectingFace}
                    className="w-full py-2 px-3 rounded-lg bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-600 hover:to-indigo-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isAutoDetectingFace ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        <span>AI Scanning Face & Movement Trajectory...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                        <span>🎯 Auto-Track Speaker (AI Dynamic Face Centering)</span>
                      </>
                    )}
                  </button>

                  {/* Preset Framing Buttons */}
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => { setVideoCropX(28); setHasManualCropped(true); showToast('Framing: Left 28%') }}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-all cursor-pointer ${
                        videoCropX === 28 ? 'bg-purple-900/60 border-purple-500 text-purple-200 font-bold' : 'bg-[#181926] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      ⬅️ Left 28%
                    </button>
                    <button
                      type="button"
                      onClick={() => { setVideoCropX(50); setHasManualCropped(true); showToast('Framing: Center 50%') }}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-all cursor-pointer ${
                        videoCropX === 50 ? 'bg-purple-900/60 border-purple-500 text-purple-200 font-bold' : 'bg-[#181926] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      🎯 Center 50%
                    </button>
                    <button
                      type="button"
                      onClick={() => { setVideoCropX(72); setHasManualCropped(true); showToast('Framing: Right 72%') }}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-all cursor-pointer ${
                        videoCropX === 72 ? 'bg-purple-900/60 border-purple-500 text-purple-200 font-bold' : 'bg-[#181926] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      ➡️ Right 72%
                    </button>
                  </div>

                  {/* Range Slider */}
                  <div className="space-y-1">
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={videoCropX}
                      onChange={(e) => {
                        setVideoCropX(Number(e.target.value))
                        setHasManualCropped(true)
                      }}
                      className="w-full accent-purple-500 cursor-pointer h-1.5 bg-zinc-800 rounded-lg"
                    />
                    <div className="flex justify-between text-[9px] text-zinc-500 font-mono">
                      <span>0% (Left)</span>
                      <span>50% (Center)</span>
                      <span>100% (Right)</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Cut Transitions */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-zinc-200 flex items-center justify-between">
                  <span>Video Transition</span>
                  <span className="text-[10px] text-zinc-400">Cinematic</span>
                </label>
                <div className="grid grid-cols-4 gap-1.5 text-xs">
                  {[
                    { id: 'none', label: '✂️ Cut' },
                    { id: 'fade_black', label: '⬛ Fade Black' },
                    { id: 'dissolve', label: '🌫️ Dissolve' },
                    { id: 'zoom', label: '🔍 Zoom Flash' }
                  ].map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => setTransition(tr.id)}
                      className={`p-2 rounded-lg border text-center transition-all cursor-pointer ${
                        transition === tr.id
                          ? 'bg-purple-950/60 border-purple-500 text-purple-200 font-bold'
                          : 'bg-[#12131f] border-[#222436] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <span className="block text-[11px]">{tr.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Subtitle Positioning (Move Subtitle Up, Down, Sideways) */}
              <div className="space-y-3 p-3 rounded-xl bg-[#12131f] border border-[#222436]">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                    <Move className="h-3.5 w-3.5 text-purple-400" />
                    <span>Move Subtitle Position</span>
                  </label>
                  <span className="text-[10px] font-mono text-purple-300 font-bold">
                    X: {textPositionX}% • Y: {textPositionY}%
                  </span>
                </div>

                {/* Vertical Up / Down */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>Vertical (Up / Down)</span>
                    <span className="font-mono text-purple-300 text-[10px]">{textPositionY}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    step={1}
                    value={textPositionY}
                    onChange={(e) => setTextPositionY(parseInt(e.target.value))}
                    className="w-full accent-purple-500 cursor-pointer h-1.5"
                  />
                  <div className="grid grid-cols-3 gap-1.5 pt-0.5 text-xs">
                    {[
                      { label: 'Top (20%)', val: 20 },
                      { label: 'Center (42%)', val: 42 },
                      { label: 'Bottom (80%)', val: 80 }
                    ].map((pos) => (
                      <button
                        key={pos.label}
                        type="button"
                        onClick={() => setTextPositionY(pos.val)}
                        className={`py-1 rounded-lg border text-center text-xs transition-colors cursor-pointer ${
                          textPositionY === pos.val
                            ? 'bg-purple-950/60 border-purple-500 text-purple-200 font-bold'
                            : 'bg-[#0d0e17] border-[#1e202f] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Horizontal Sideways / Center */}
                <div className="space-y-1 pt-1 border-t border-[#1e202f]">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>Sideways (Left / Center / Right)</span>
                    <span className="font-mono text-purple-300 text-[10px]">{textPositionX}%</span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={85}
                    step={1}
                    value={textPositionX}
                    onChange={(e) => setTextPositionX(parseInt(e.target.value))}
                    className="w-full accent-purple-500 cursor-pointer h-1.5"
                  />
                  <div className="grid grid-cols-3 gap-1.5 pt-0.5 text-xs">
                    {[
                      { label: 'Left (22%)', val: 22 },
                      { label: 'Center (50%)', val: 50 },
                      { label: 'Right (78%)', val: 78 }
                    ].map((pos) => (
                      <button
                        key={pos.label}
                        type="button"
                        onClick={() => setTextPositionX(pos.val)}
                        className={`py-1 rounded-lg border text-center text-xs transition-colors cursor-pointer ${
                          textPositionX === pos.val
                            ? 'bg-purple-950/60 border-purple-500 text-purple-200 font-bold'
                            : 'bg-[#0d0e17] border-[#1e202f] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Subtitle Sizing & Scale (Increase Subtitle) */}
              <div className="space-y-2 p-3 rounded-xl bg-[#12131f] border border-[#222436]">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                    <ZoomIn className="h-3.5 w-3.5 text-purple-400" />
                    <span>Increase Subtitle Size</span>
                  </label>
                  <span className="text-[10px] font-mono text-purple-300 font-bold">{fontSizeScale.toFixed(1)}x Scale</span>
                </div>

                <input
                  type="range"
                  min={0.6}
                  max={2.2}
                  step={0.1}
                  value={fontSizeScale}
                  onChange={(e) => setFontSizeScale(parseFloat(e.target.value))}
                  className="w-full accent-purple-500 cursor-pointer h-1.5"
                />

                <div className="grid grid-cols-4 gap-1.5 pt-1 text-xs font-mono">
                  {[0.8, 1.0, 1.3, 1.6].map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => setFontSizeScale(sc)}
                      className={`py-1 rounded text-center text-xs transition-colors cursor-pointer ${
                        Math.abs(fontSizeScale - sc) < 0.05
                          ? 'bg-purple-950/60 border border-purple-500 text-purple-200 font-bold'
                          : 'bg-[#0d0e17] border border-[#1e202f] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {sc}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Subtitle Burn Switch */}
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#12131f] border border-[#222436]">
                <div>
                  <span className="text-xs font-bold text-zinc-200 block">Subtitles Burn Switch</span>
                  <span className="text-[10px] text-zinc-500">Toggle captions burned onto exported MP4</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBurnCaptions(!burnCaptions)}
                  className={`text-[10px] px-3 py-1.5 rounded-lg font-mono font-bold transition-all cursor-pointer ${
                    burnCaptions
                      ? 'bg-purple-950 text-purple-300 border border-purple-700'
                      : 'bg-rose-950/80 text-rose-300 border border-rose-800'
                  }`}
                >
                  {burnCaptions ? 'Captions: ON' : 'Clean (No Captions)'}
                </button>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 5: EXPORT, 4K RESOLUTION, WATERMARK & SOCIAL SHARING          */}
          {/* ================================================================= */}
          {editorTab === 'export' && (
            <div className="flex-1 p-4 overflow-y-auto space-y-4 custom-scrollbar">
              <div>
                <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Share2 className="h-3.5 w-3.5 text-pink-400" />
                  <span>Export & Multi-Platform Publishing</span>
                </h4>
                <p className="text-[11px] text-zinc-400">Choose instant device export or full cloud rendering with 4K & ASS captions.</p>
              </div>

              {/* PRIMARY EXPORT ENGINE SELECTOR CARD */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* 1. Fast Device Export */}
                <div className="p-3.5 rounded-2xl bg-gradient-to-b from-[#0d1c1a] to-[#0c1418] border border-emerald-500/40 space-y-2.5 flex flex-col justify-between shadow-lg">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-emerald-300 font-bold text-xs">
                      <Zap className="h-4 w-4 fill-emerald-400 text-emerald-400" />
                      <span>⚡ Fast Device Export</span>
                    </div>
                    <p className="text-[11px] text-zinc-300 leading-snug">
                      Instant client-side slice & render. 0s cloud upload delay, 0 MB cloud storage used. Perfect for cuts, outside videos, and animated outros.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleInstantDeviceExport}
                    disabled={isClientExporting || isRendering}
                    className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isClientExporting ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        <span>Exporting {clientExportProgress}%...</span>
                      </>
                    ) : (
                      <>
                        <Download className="h-3.5 w-3.5" />
                        <span>⚡ Export on This Device</span>
                      </>
                    )}
                  </button>
                </div>

                {/* 2. Studio Cloud Render */}
                <div className="p-3.5 rounded-2xl bg-gradient-to-b from-[#180f24] to-[#110e1a] border border-purple-500/40 space-y-2.5 flex flex-col justify-between shadow-lg">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-purple-300 font-bold text-xs">
                      <Sparkles className="h-4 w-4 text-purple-400" />
                      <span>☁️ Studio Cloud Render</span>
                    </div>
                    <p className="text-[11px] text-zinc-300 leading-snug">
                      High-end FFmpeg server processing with 4K Ultra HD encoding, ASS karaoke subtitle burn-in, and smart face centering.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleTriggerReRender}
                    disabled={isRendering || isClientExporting}
                    className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white text-xs font-bold transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isRendering ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        <span>Rendering {renderProgress}%...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                        <span>☁️ Start Cloud Render</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Resolution Selector (4K Ultra HD, 1080p, 720p, 480p) */}
              <div className="space-y-2 p-3.5 rounded-xl bg-[#12131f] border border-[#222436]">
                <label className="text-xs font-bold text-zinc-200 flex items-center justify-between">
                  <span>Export Resolution</span>
                  <span className="text-[10px] text-purple-400 font-mono">FFmpeg Encoder</span>
                </label>
                <div className="grid grid-cols-4 gap-1.5 text-xs">
                  {[
                    { id: '4k', label: '4K Ultra', sub: '2160p' },
                    { id: '1080p', label: '1080p', sub: 'Full HD' },
                    { id: '720p', label: '720p', sub: 'Fast HD' },
                    { id: '480p', label: '480p', sub: 'Light SD' }
                  ].map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      onClick={() => setResolution(res.id as any)}
                      className={`p-2 rounded-lg border text-center transition-all cursor-pointer ${
                        resolution === res.id
                          ? 'bg-purple-950/80 border-purple-500 text-purple-200 font-bold shadow'
                          : 'bg-[#0d0e17] border-[#1e202f] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <span className="block text-xs font-bold">{res.label}</span>
                      <span className="text-[9px] text-zinc-500 block">{res.sub}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Video Quality Engine & Bitrate Settings */}
              <div className="space-y-2.5 p-3.5 rounded-xl bg-[#12131f] border border-[#222436]">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="text-xs font-bold text-zinc-200 block">Video Quality & Bitrate Engine</label>
                    <span className="text-[10px] text-zinc-400">Controls CRF quantization, sharpness & encoding bitrate</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-950/80 text-emerald-300 border border-emerald-800">
                    {videoQuality === 'ultra' ? '💎 Ultra Studio' : (videoQuality === 'high' ? '⚡ High (CRF 18)' : '⚖️ Balanced')}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  {[
                    { id: 'ultra', label: '💎 Ultra Studio', sub: 'CRF 16 • Max Detail', desc: 'Virtually lossless' },
                    { id: 'high', label: '⚡ High Quality', sub: 'CRF 18 • Recommended', desc: 'Crisp & vibrant' },
                    { id: 'balanced', label: '⚖️ Balanced', sub: 'CRF 22 • Light File', desc: 'Fast export' }
                  ].map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => {
                        setVideoQuality(q.id as any)
                        playSoundEffect('pop')
                        showToast(`Quality set to: ${q.label}`)
                      }}
                      className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
                        videoQuality === q.id
                          ? 'bg-gradient-to-b from-purple-950/90 to-[#1b1429] border-purple-500 text-purple-200 font-bold shadow-lg shadow-purple-950/40 ring-1 ring-purple-500/50'
                          : 'bg-[#0d0e17] border-[#1e202f] text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                      }`}
                    >
                      <span className="text-xs font-bold block mb-0.5">{q.label}</span>
                      <span className="text-[9px] text-zinc-400 font-mono block">{q.sub}</span>
                    </button>
                  ))}
                </div>

                {/* Live Specification Readout Badge */}
                <div className="p-2 rounded-lg bg-black/40 border border-zinc-800/80 flex items-center justify-between text-[10px] text-zinc-400">
                  <div className="flex items-center gap-1.5 font-mono">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span>
                      {resolution.toUpperCase()} ({resolution === '4k' ? '3840x2160' : (resolution === '1080p' ? '1080x1920' : (resolution === '720p' ? '720x1280' : '480x854'))})
                    </span>
                  </div>
                  <span className="font-mono text-purple-300">
                    {resolution === '4k'
                      ? (videoQuality === 'ultra' ? '36 Mbps • 60 FPS' : '26 Mbps • 60 FPS')
                      : resolution === '1080p'
                      ? (videoQuality === 'ultra' ? '22 Mbps • 60 FPS' : (videoQuality === 'high' ? '16 Mbps • 60 FPS' : '9 Mbps • 30 FPS'))
                      : '10 Mbps • 30 FPS'}
                  </span>
                </div>
              </div>

              {/* Watermark Controls */}
              <div className="p-3.5 rounded-xl bg-[#12131f] border border-[#222436] space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-zinc-200 block">Export Watermark</span>
                      {isFreeTierUser ? (
                        <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-amber-950/70 text-amber-300 font-bold border border-amber-700/50">
                          Free Tier
                        </span>
                      ) : (
                        <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-purple-950/70 text-purple-300 font-bold border border-purple-700/50">
                          PRO Clean
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-zinc-500">
                      {isFreeTierUser
                        ? 'Free tier includes subtle branding watermark. Pro users get 100% clean exports.'
                        : 'Clean export by default. You can optionally toggle your custom brand watermark.'}
                    </span>
                  </div>
                  {!isFreeTierUser ? (
                    <button
                      type="button"
                      onClick={() => setWatermark(!watermark)}
                      className={`text-[10px] font-mono px-2.5 py-1 rounded font-bold transition-all cursor-pointer ${
                        watermark
                          ? 'bg-purple-950 text-purple-300 border border-purple-700'
                          : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                      }`}
                    >
                      {watermark ? 'Custom WM: ON' : 'Watermark: OFF'}
                    </button>
                  ) : (
                    <div className="text-[10px] font-mono px-2.5 py-1 rounded font-bold bg-amber-950/80 text-amber-200 border border-amber-700/60 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                      <span>Free Watermark</span>
                    </div>
                  )}
                </div>

                {/* Custom Brand Watermark Text Input */}
                {((!isFreeTierUser && watermark) || isFreeTierUser) && (
                  <div>
                    <label className="text-[10px] text-zinc-400 font-semibold block mb-1">
                      {isFreeTierUser ? 'Watermark Branding Text:' : 'Custom Brand Watermark Text:'}
                    </label>
                    <input
                      type="text"
                      value={watermarkText}
                      onChange={(e) => setWatermarkText(e.target.value)}
                      placeholder={isFreeTierUser ? 'ClipMaster AI' : '@YourBrand or Channel'}
                      className="w-full bg-[#0a0a0f] border border-zinc-700 focus:border-purple-500 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                    />
                  </div>
                )}
              </div>

              {/* Direct Social Media Share Button (Native Web Share API) */}
              <div className="p-3.5 rounded-xl bg-gradient-to-r from-purple-950/50 via-[#161726] to-pink-950/50 border border-purple-500/40 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Smartphone className="h-4 w-4 text-pink-400" />
                    <span>Direct Share to Social Media</span>
                  </span>
                  <span className="text-[10px] text-purple-300 font-mono">Phone & Web</span>
                </div>
                <p className="text-[11px] text-zinc-300 leading-relaxed">
                  Open your phone's native sharing sheet directly into TikTok, Instagram, WhatsApp, or Twitter.
                </p>
                <button
                  type="button"
                  onClick={handleDirectShare}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white text-xs font-bold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Share2 className="h-4 w-4" />
                  <span>📲 Share Directly to Social Media</span>
                </button>
                {copiedKey === 'direct_share_link' && (
                  <p className="text-[10px] text-emerald-400 text-center font-semibold pt-1">
                    ✓ Shareable MP4 link copied! Paste directly into social apps.
                  </p>
                )}
              </div>

              {/* Platform Selector Buttons */}
              <div className="space-y-2">
                <span className="text-[11px] font-semibold text-zinc-300 block">Ready-to-Post Platform Kits:</span>
                <div className="grid grid-cols-5 gap-1.5 p-1 rounded-xl bg-[#12131f] border border-[#232538]">
                  {[
                    { id: 'youtube', label: 'YouTube', icon: YouTubeIcon, color: 'text-red-500' },
                    { id: 'tiktok', label: 'TikTok', icon: TikTokIcon, color: 'text-cyan-400' },
                    { id: 'instagram', label: 'Reels', icon: InstagramIcon, color: 'text-pink-400' },
                    { id: 'facebook', label: 'FB', icon: FacebookIcon, color: 'text-blue-400' },
                    { id: 'x', label: 'X', icon: XTwitterIcon, color: 'text-zinc-200' }
                  ].map((p) => {
                    const IconComp = p.icon
                    const active = selectedPlatform === p.id
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedPlatform(p.id as any)}
                        className={`py-2 rounded-lg flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                          active
                            ? 'bg-purple-950/80 border border-purple-500/70 text-white font-bold shadow-sm'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        <IconComp className={`h-4 w-4 ${p.color}`} />
                        <span className="text-[9px]">{p.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Platform Metadata Card */}
              {metadata && metadata.platforms && metadata.platforms[selectedPlatform] && (
                <div className="p-3.5 rounded-xl bg-[#12131f] border border-[#222436] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <PlatformBadge platform={selectedPlatform} />
                    <span className="text-[10px] text-zinc-500 font-mono">
                      {metadata.platforms[selectedPlatform].character_count} chars
                    </span>
                  </div>

                  <div>
                    <label className="text-[10px] text-zinc-400 font-semibold block mb-1">Viral Title / Hook:</label>
                    <div className="p-2 rounded-lg bg-[#0a0a0f] border border-zinc-800 text-xs text-white font-medium flex items-center justify-between gap-2">
                      <span className="truncate">{metadata.platforms[selectedPlatform].title}</span>
                      <button
                        onClick={() => copyToClipboard(metadata.platforms[selectedPlatform].title, 'platform_title')}
                        className="text-purple-400 hover:text-purple-300 shrink-0 text-xs cursor-pointer"
                      >
                        {copiedKey === 'platform_title' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="text-[10px] text-zinc-400 font-semibold block mb-1">Post Caption & Viral Tags:</label>
                    <div className="relative">
                      <textarea
                        readOnly
                        rows={4}
                        value={metadata.platforms[selectedPlatform].description}
                        className="w-full bg-[#0a0a0f] border border-zinc-800 rounded-lg p-2 text-xs text-zinc-300 focus:outline-none resize-none font-mono"
                      />
                      <button
                        onClick={() => copyToClipboard(metadata.platforms[selectedPlatform].description, 'platform_desc')}
                        className="absolute top-2 right-2 px-2 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-bold flex items-center gap-1 shadow cursor-pointer"
                      >
                        {copiedKey === 'platform_desc' ? (
                          <>
                            <Check className="h-3 w-3" />
                            <span>Copied!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy All</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Download Button */}
                  <a
                    href={`/api/clips/${clip.id}/download`}
                    download
                    className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download MP4 for {metadata.platforms[selectedPlatform].name}</span>
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* KEYBOARD SHORTCUTS CHEAT SHEET MODAL */}
      {showShortcutsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowShortcutsModal(false)
          }}
        >
          <div className="bg-[#0e0f18] border border-purple-500/40 rounded-3xl max-w-xl w-full p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-150 relative">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-xl bg-purple-600/30 border border-purple-500/50 flex items-center justify-center text-purple-300">
                  <Keyboard className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Master Editor Keyboard Shortcuts</h3>
                  <p className="text-[11px] text-zinc-400">High-speed keyboard commands for cutting, trimming & playback</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowShortcutsModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs max-h-[60vh] overflow-y-auto custom-scrollbar pr-1">
              {/* Trimming & Cutting */}
              <div className="p-3.5 rounded-2xl bg-[#141522] border border-[#23253b] space-y-2">
                <span className="text-[11px] font-bold text-purple-300 uppercase tracking-wider flex items-center gap-1.5">
                  <Scissors className="h-3.5 w-3.5 text-purple-400" />
                  <span>Cutting & Trimming</span>
                </span>
                <div className="space-y-1.5 text-zinc-300 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span>Cut / Split at Playhead</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-purple-200 font-mono text-[10px] border border-zinc-700">C or S</kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Set Trim In-Point</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-purple-200 font-mono text-[10px] border border-zinc-700">[ or I</kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Set Trim Out-Point</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-purple-200 font-mono text-[10px] border border-zinc-700">] or O</kbd>
                  </div>
                </div>
              </div>

              {/* Playback & Scrubbing */}
              <div className="p-3.5 rounded-2xl bg-[#141522] border border-[#23253b] space-y-2">
                <span className="text-[11px] font-bold text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
                  <Play className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Playback & Scrubbing</span>
                </span>
                <div className="space-y-1.5 text-zinc-300 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span>Play / Pause</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-cyan-200 font-mono text-[10px] border border-zinc-700">Space / K</kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Step 1s Back / Forward</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-cyan-200 font-mono text-[10px] border border-zinc-700">← / →</kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Jog Scrub 2s</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-cyan-200 font-mono text-[10px] border border-zinc-700">J / L</kbd>
                  </div>
                </div>
              </div>

              {/* Overlays & Erasing */}
              <div className="p-3.5 rounded-2xl bg-[#141522] border border-[#23253b] space-y-2">
                <span className="text-[11px] font-bold text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                  <Type className="h-3.5 w-3.5 text-amber-400" />
                  <span>Text, Subtitles & Audio</span>
                </span>
                <div className="space-y-1.5 text-zinc-300 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span>Quick Add Text Overlay</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-amber-200 font-mono text-[10px] border border-zinc-700">T</kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Erase Subtitle / Delete</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-amber-200 font-mono text-[10px] border border-zinc-700">Del / Backspace</kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Mute / Unmute Audio</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-amber-200 font-mono text-[10px] border border-zinc-700">M</kbd>
                  </div>
                </div>
              </div>

              {/* Navigation & Export */}
              <div className="p-3.5 rounded-2xl bg-[#141522] border border-[#23253b] space-y-2">
                <span className="text-[11px] font-bold text-pink-300 uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-pink-400" />
                  <span>Tabs & Rendering</span>
                </span>
                <div className="space-y-1.5 text-zinc-300 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span>Switch Tabs 1 - 5</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-pink-200 font-mono text-[10px] border border-zinc-700">1 - 5</kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>⚡ Re-Render with Edits</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-pink-200 font-mono text-[10px] border border-zinc-700">Ctrl+Enter / Ctrl+S</kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Back / Close (Once)</span>
                    <kbd className="px-2 py-0.5 rounded bg-zinc-800 text-pink-200 font-mono text-[10px] border border-zinc-700">Esc</kbd>
                  </div>
                </div>
              </div>
            </div>

            <div className="text-center pt-2">
              <button
                type="button"
                onClick={() => setShowShortcutsModal(false)}
                className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-md transition-all cursor-pointer"
              >
                Close (Press Esc)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export const MasterEditor = CapCutEditor
export default CapCutEditor
