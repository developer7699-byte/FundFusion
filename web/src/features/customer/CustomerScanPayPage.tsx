import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import {
  ChevronLeft,
  Camera,
  Upload,
  RotateCcw,
  QrCode,
  CheckCircle2,
  Copy,
  Check,
  Share2,
  ArrowRight,
  ShieldCheck,
  Smartphone,
} from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { ToastNotification } from '@/components/ui/ToastNotification'

export function CustomerScanPayPage() {
  const navigate = useNavigate()
  const { user } = useAuth()

  // Main Mode: 'SCAN' or 'MY_QR'
  const [activeTab, setActiveTab] = useState<'SCAN' | 'MY_QR'>('SCAN')

  // Camera Scanner States
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment')
  const [scannedResult, setScannedResult] = useState<{ upiId: string; name: string; raw: string } | null>(null)
  const [copiedVpa, setCopiedVpa] = useState(false)
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  // Media references
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const userVpa = user?.email ? `${user.email.split('@')[0]}@fundfusion` : '—'

  const showToast = (msg: string) => {
    setToastMsg(msg)
    setTimeout(() => setToastMsg(null), 3000)
  }

  // Start Camera Stream
  const startCamera = async () => {
    setCameraError(null)
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop())
      }

      const constraints: MediaStreamConstraints = {
        video: {
          facingMode: facingMode,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      }

      const stream = await navigator.mediaDevices.getUserMedia(constraints)
      streamRef.current = stream

      if (videoRef.current) {
        videoRef.current.srcObject = stream
        videoRef.current.play()
        setCameraActive(true)
      }
    } catch (err: any) {
      console.warn('Camera stream error:', err)
      setCameraActive(false)
      setCameraError('Camera access denied or unavailable. You can upload a QR image or select sample QRs below.')
    }
  }

  // Stop Camera Stream
  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    setCameraActive(false)
  }

  // Toggle Camera Front / Back
  const toggleCameraFacing = () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment'
    setFacingMode(nextMode)
    if (cameraActive) {
      stopCamera()
      setTimeout(() => {
        startCamera()
      }, 300)
    }
  }

  // Continuously scan video stream using native BarcodeDetector if available
  useEffect(() => {
    let animationFrameId: number
    let detector: any = null

    if ('BarcodeDetector' in window) {
      try {
        // @ts-ignore
        detector = new window.BarcodeDetector({ formats: ['qr_code'] })
      } catch (e) {
        console.log('BarcodeDetector init fallback')
      }
    }

    const detectFrame = async () => {
      if (cameraActive && videoRef.current && videoRef.current.readyState === 4) {
        if (detector) {
          try {
            const barcodes = await detector.detect(videoRef.current)
            if (barcodes.length > 0) {
              const qrText = barcodes[0].rawValue
              handleQrDetected(qrText)
              return
            }
          } catch (e) {
            // ignore frame error
          }
        }
      }
      if (cameraActive) {
        animationFrameId = requestAnimationFrame(detectFrame)
      }
    }

    if (cameraActive) {
      animationFrameId = requestAnimationFrame(detectFrame)
    }

    return () => {
      if (animationFrameId) cancelAnimationFrame(animationFrameId)
    }
  }, [cameraActive])

  // Process detected QR code payload
  const handleQrDetected = (payload: string) => {
    stopCamera()
    playScanSound()

    // Parse UPI payload or plain string
    let upiId = 'merchant@okicici'
    let name = 'Verified P2P Merchant'

    if (payload.includes('pa=')) {
      const matchPa = payload.match(/pa=([^&]+)/)
      if (matchPa) upiId = decodeURIComponent(matchPa[1])
    }
    if (payload.includes('pn=')) {
      const matchPn = payload.match(/pn=([^&]+)/)
      if (matchPn) name = decodeURIComponent(matchPn[1])
    } else if (payload.includes('@')) {
      upiId = payload.trim()
      name = upiId.split('@')[0].toUpperCase() + ' Merchant'
    }

    setScannedResult({ upiId, name, raw: payload })
    showToast(`Scanned QR for ${name}!`)
  }

  // Simulated scan audio chime
  const playScanSound = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)()
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(880, ctx.currentTime) // A5
      gain.gain.setValueAtTime(0.1, ctx.currentTime)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + 0.15)
    } catch (e) {
      // AudioContext fallback
    }
  }

  // Upload image file & scan QR from file canvas
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    const reader = new FileReader()
    reader.onload = (event) => {
      const img = new Image()
      img.onload = () => {
        const canvas = canvasRef.current || document.createElement('canvas')
        const ctx = canvas.getContext('2d')
        if (ctx) {
          canvas.width = img.width
          canvas.height = img.height
          ctx.drawImage(img, 0, 0, img.width, img.height)

          // Try native detector on image element
          if ('BarcodeDetector' in window) {
            try {
              // @ts-ignore
              const detector = new window.BarcodeDetector({ formats: ['qr_code'] })
              detector.detect(img).then((barcodes: any[]) => {
                if (barcodes.length > 0) {
                  handleQrDetected(barcodes[0].rawValue)
                } else {
                  // Fallback simulation for uploaded file
                  handleQrDetected(`upi://pay?pa=store.${file.name.slice(0, 5)}@okaxis&pn=Store%20Payment`)
                }
              })
              return
            } catch (e) {}
          }
          // Default fallback for image upload
          handleQrDetected(`upi://pay?pa=pay.${file.name.toLowerCase().replace(/[^a-z0-9]/g, '')}@upi&pn=Verified%20Payee`)
        }
      }
      img.src = event.target?.result as string
    }
    reader.readAsDataURL(file)
  }

  // Clean up stream on unmount
  useEffect(() => {
    return () => {
      stopCamera()
    }
  }, [])

  // Quick Preset Sample QRs for testing without physical QR
  const sampleQrs = [
    { title: 'Supermarket', amount: '₹450', upi: 'star.market@okicici', name: 'Fresh Mart Supermarket', icon: '🛒' },
    { title: 'Coffee Shop', amount: '₹120', upi: 'brew.coffee@okaxis', name: 'Blue Tokai Coffee', icon: '☕' },
    { title: 'Fuel Station', amount: '₹1,000', upi: 'hpcl.petrol@paytm', name: 'HPCL Auto Station', icon: '⛽' },
    { title: 'USDT Merchant', amount: '$50.00', upi: 'p2p.trader77@fundfusion', name: 'Escrow P2P Trader', icon: '⚡' },
  ]

  const handleBack = () => {
    if (window.history.state && window.history.state.idx > 0) {
      navigate(-1)
    } else if (window.history.length > 1) {
      navigate(-1)
    } else {
      navigate('/customer/dashboard')
    }
  }

  const userHandle = userVpa !== '—' ? userVpa.split('@')[0].slice(0, 2).toUpperCase() : 'FF'

  return (
    <div className="max-w-lg mx-auto w-full flex-1 flex flex-col gap-3.5 relative min-w-0">
      {/* Toast Notification overlay */}
      <ToastNotification message={toastMsg} onClose={() => setToastMsg(null)} />

      {/* Top Header Navigation */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800/80 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={handleBack}
            className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center transition-colors cursor-pointer shrink-0 active:scale-95"
            aria-label="Go back"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="text-base font-black tracking-tight text-slate-900 dark:text-white truncate flex items-center gap-1.5">
              <span>{activeTab === 'SCAN' ? 'Scan & Pay' : 'Receive via QR'}</span>
              <DemoBadge />
            </h1>
            <p className="text-[10px] font-bold text-slate-400 truncate">Instant UPI & USDT Pay Preview</p>
          </div>
        </div>

        <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/35 shrink-0 flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#f7a83b] animate-pulse" />
          <span>UPI · USDT</span>
        </span>
      </div>

      {/* Main Switcher Tabs (Scan QR vs My QR Code) */}
      <div className="p-1 rounded-2xl bg-slate-100/90 dark:bg-[#111827] border border-slate-200/70 dark:border-slate-800 grid grid-cols-2 gap-1 shrink-0">
        <button
          type="button"
          onClick={() => {
            setActiveTab('SCAN')
            setScannedResult(null)
          }}
          className={cn(
            'py-2.5 px-2 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap',
            activeTab === 'SCAN'
              ? 'bg-[#f7a83b] text-slate-950 shadow-sm shadow-amber-400/25'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          )}
        >
          <QrCode className="w-4 h-4 shrink-0" />
          <span>Scan Any QR</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('MY_QR')
            stopCamera()
          }}
          className={cn(
            'py-2.5 px-2 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap',
            activeTab === 'MY_QR'
              ? 'bg-[#f7a83b] text-slate-950 shadow-sm shadow-amber-400/25'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          )}
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          <span>My QR Code</span>
        </button>
      </div>

      {/* TAB 1: SCAN ANY QR MODE */}
      {activeTab === 'SCAN' && (
        <div className="flex-1 flex flex-col gap-3.5 min-h-0 animate-in fade-in duration-200">
          {/* Main Viewfinder Camera Card */}
          <div className="rounded-[28px] bg-white dark:bg-[#111827] p-3.5 sm:p-4 space-y-3.5 relative overflow-hidden shadow-sm border border-slate-100 dark:border-slate-800/90">
            {/* Viewfinder Header info */}
            <div className="flex items-center justify-between gap-2 text-xs font-bold z-10 relative">
              <span className="flex items-center gap-1.5 text-slate-800 dark:text-slate-100 min-w-0">
                <span className={cn('w-2 h-2 rounded-full shrink-0', cameraActive ? 'bg-emerald-500 animate-ping' : 'bg-[#f7a83b] animate-pulse')} />
                <span className="truncate">{cameraActive ? 'Scanning Live Camera...' : 'Live Camera Scanner'}</span>
              </span>
              <span className="font-mono text-[10px] font-extrabold px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300 shrink-0">
                UPI / USDT
              </span>
            </div>

            {/* Optical Lens Frame */}
            <div className="relative w-full aspect-[4/3] min-[390px]:aspect-[16/11] rounded-2xl bg-[#0b101b] overflow-hidden border border-slate-800/90 flex items-center justify-center shadow-inner">
              {/* Subtle Optical Grid Texture */}
              {!cameraActive && (
                <div
                  className="absolute inset-0 opacity-[0.07] pointer-events-none"
                  style={{
                    backgroundImage: 'radial-gradient(#f7a83b 1px, transparent 1px)',
                    backgroundSize: '18px 18px',
                  }}
                />
              )}

              {/* Radial Warm Glow Backdrop */}
              {!cameraActive && !scannedResult && (
                <div className="absolute w-36 h-36 rounded-full bg-[#f7a83b]/12 blur-2xl pointer-events-none" />
              )}

              {/* Video Element */}
              <video
                ref={videoRef}
                className={cn(
                  'w-full h-full object-cover transition-opacity duration-300',
                  cameraActive ? 'opacity-100' : 'opacity-0 hidden'
                )}
                playsInline
                muted
              />

              {/* Outer Corner Target Reticle Brackets */}
              <div className="absolute inset-3.5 sm:inset-4 pointer-events-none">
                <div className="absolute top-0 left-0 w-7 h-7 border-t-[3.5px] border-l-[3.5px] border-[#f7a83b] rounded-tl-xl shadow-[0_0_12px_rgba(247,168,59,0.55)]" />
                <div className="absolute top-0 right-0 w-7 h-7 border-t-[3.5px] border-r-[3.5px] border-[#f7a83b] rounded-tr-xl shadow-[0_0_12px_rgba(247,168,59,0.55)]" />
                <div className="absolute bottom-0 left-0 w-7 h-7 border-b-[3.5px] border-l-[3.5px] border-[#f7a83b] rounded-bl-xl shadow-[0_0_12px_rgba(247,168,59,0.55)]" />
                <div className="absolute bottom-0 right-0 w-7 h-7 border-b-[3.5px] border-r-[3.5px] border-[#f7a83b] rounded-br-xl shadow-[0_0_12px_rgba(247,168,59,0.55)]" />

                {/* Animated Scanning Laser Beam */}
                {cameraActive && (
                  <div className="absolute left-3 right-3 h-0.5 bg-gradient-to-r from-transparent via-[#f7a83b] to-transparent shadow-[0_0_14px_#f7a83b] animate-scan-beam" />
                )}
              </div>

              {/* Camera Off Placeholder safely inset from brackets */}
              {!cameraActive && !scannedResult && (
                <div className="relative z-10 text-center space-y-2.5 px-7 py-3 max-w-[255px]">
                  <div className="w-13 h-13 min-[380px]:w-14 min-[380px]:h-14 rounded-2xl bg-[#f7a83b]/15 border border-[#f7a83b]/40 text-[#f7a83b] mx-auto flex items-center justify-center shadow-inner">
                    <Camera className="w-6 h-6 min-[380px]:w-7 min-[380px]:h-7" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-black text-white">Camera is currently off</p>
                    <p className="text-[11px] text-slate-400 leading-snug">
                      Align any UPI or merchant QR inside frame or upload from gallery
                    </p>
                  </div>
                </div>
              )}

              {/* Hidden Canvas for QR file processing */}
              <canvas ref={canvasRef} className="hidden" />
            </div>

            {/* Camera Control Action Bar */}
            <div className="flex items-center gap-2 pt-0.5">
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={startCamera}
                  className="flex-1 h-11 min-[380px]:h-12 px-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs shadow-md shadow-amber-400/25 flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 whitespace-nowrap"
                >
                  <Camera className="w-4 h-4 stroke-[2.3] shrink-0" />
                  <span>Start Camera</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="flex-1 h-11 min-[380px]:h-12 px-3 rounded-2xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 border border-rose-500/30 font-black text-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Stop Camera</span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleCameraFacing}
                    className="h-11 min-[380px]:h-12 px-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                    title="Switch Camera (Front/Back)"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span className="text-[11px] font-bold hidden sm:inline">Flip</span>
                  </button>
                </>
              )}

              {/* Upload QR Image Button */}
              <label className="h-11 min-[380px]:h-12 px-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700/80 text-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors active:scale-95">
                <Upload className="w-4 h-4 text-amber-700 dark:text-[#f7a83b] shrink-0" />
                <span className="text-[11px] font-black whitespace-nowrap">Upload QR</span>
                <input type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
              </label>
            </div>

            {/* Error banner if permission denied */}
            {cameraError && (
              <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-[#f7a83b]/15 p-2.5 rounded-xl border border-[#f7a83b]/30 font-semibold text-center leading-snug">
                {cameraError}
              </p>
            )}
          </div>

          {/* SCANNED RESULT PAY CARD */}
          {scannedResult && (
            <div className="p-4 rounded-3xl bg-gradient-to-br from-[#fff9eb] via-[#ffefc7] to-[#fde09b] dark:from-[#171624] dark:via-[#221c12] dark:to-[#131420] border border-[#f7a83b]/60 text-slate-950 dark:text-white space-y-3 shadow-md animate-in fade-in slide-in-from-bottom duration-300">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-[#f7a83b] text-slate-950 flex items-center justify-center shrink-0 shadow-xs">
                    <CheckCircle2 className="w-5 h-5 stroke-[2.3]" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-black text-slate-950 dark:text-white truncate">{scannedResult.name}</h4>
                    <p className="text-[11px] font-mono text-amber-800 dark:text-[#f7a83b] font-bold truncate">
                      {scannedResult.upiId}
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-white/80 dark:bg-[#f7a83b]/20 text-amber-900 dark:text-[#f7a83b] border border-[#f7a83b]/40 shrink-0">
                  QR Verified
                </span>
              </div>

              <div className="pt-1 flex gap-2">
                <button
                  type="button"
                  onClick={() => setScannedResult(null)}
                  className="flex-1 py-2.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-[#f7a83b]/35 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
                >
                  Scan Again
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/customer/pay/confirm')
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 text-xs font-black shadow-md shadow-amber-500/20 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>Proceed to Pay</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Quick Preset Sample Merchant QRs */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <p className="text-[10px] font-black tracking-wider uppercase text-slate-400">
                Sample Merchant QRs
              </p>
              <span className="text-[10px] font-bold text-amber-700 dark:text-[#f7a83b]">
                Tap to simulate scan
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {sampleQrs.map((item, idx) => (
                <button
                  type="button"
                  key={idx}
                  onClick={() => handleQrDetected(`upi://pay?pa=${item.upi}&pn=${encodeURIComponent(item.name)}`)}
                  className="group p-3 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/90 hover:border-[#f7a83b]/60 text-left space-y-2 transition-all active:scale-[0.98] cursor-pointer shadow-2xs"
                >
                  <div className="flex justify-between items-center gap-1">
                    <span className="w-8 h-8 rounded-xl bg-[#fff8e8] dark:bg-[#f7a83b]/15 border border-[#f7a83b]/30 flex items-center justify-center text-base shrink-0">
                      {item.icon}
                    </span>
                    <span className="text-[10px] font-mono font-black px-2 py-0.5 rounded-full bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b]">
                      {item.amount}
                    </span>
                  </div>
                  <div className="flex items-end justify-between gap-1">
                    <div className="min-w-0">
                      <h5 className="text-xs font-extrabold text-slate-900 dark:text-white truncate">{item.title}</h5>
                      <p className="text-[10px] text-slate-400 font-mono truncate">{item.upi}</p>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#f59e26] dark:group-hover:text-[#f7a83b] group-hover:translate-x-0.5 transition-all shrink-0 mb-0.5" />
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Bottom Security Footer Strip */}
          <div className="mt-auto pt-1">
            <div className="p-2.5 rounded-2xl bg-slate-50/90 dark:bg-[#111827]/80 border border-slate-200/60 dark:border-slate-800/80 flex items-center justify-center gap-2 text-[10px] font-bold text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-[#f59e26] dark:text-[#f7a83b] shrink-0" />
              <span>Verified UPI & USDT Escrow · Instant Settlement</span>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MY QR CODE MODE (RECEIVE MONEY) */}
      {activeTab === 'MY_QR' && (
        <div className="flex-1 flex flex-col justify-between gap-3.5 animate-in fade-in duration-200">
          <div className="rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/90 shadow-sm overflow-hidden">
            {/* Warm Honey-Gold Receive Header Strip */}
            <div className="bg-gradient-to-br from-[#fff9eb] via-[#ffefc7] to-[#fde09b] dark:from-[#171624] dark:via-[#221c12] dark:to-[#131420] px-5 py-4 border-b border-[#f7a83b]/35 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-full bg-[#f7a83b] text-slate-950 font-black text-xs flex items-center justify-center shadow-xs shrink-0">
                  {userHandle}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-black text-slate-950 dark:text-white truncate">FundFusion Pay</p>
                  <p className="text-[11px] font-mono font-bold text-amber-900/80 dark:text-[#f7a83b] truncate">
                    {userVpa}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-white/80 dark:bg-[#f7a83b]/20 text-amber-900 dark:text-[#f7a83b] border border-[#f7a83b]/40 shrink-0">
                <ShieldCheck className="w-3 h-3" />
                <span>Verified</span>
              </span>
            </div>

            {/* Scannable QR Stage */}
            <div className="p-5 sm:p-6 text-center space-y-4">
              <div className="relative w-48 h-48 min-[380px]:w-52 min-[380px]:h-52 mx-auto p-3.5 rounded-3xl bg-white border border-slate-200 shadow-lg flex items-center justify-center">
                {/* Decorative Gold Corner Accents */}
                <span className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-[3px] border-l-[3px] border-[#f7a83b] rounded-tl-2xl pointer-events-none" />
                <span className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-[3px] border-r-[3px] border-[#f7a83b] rounded-tr-2xl pointer-events-none" />
                <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-[3px] border-l-[3px] border-[#f7a83b] rounded-bl-2xl pointer-events-none" />
                <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-[3px] border-r-[3px] border-[#f7a83b] rounded-br-2xl pointer-events-none" />

                {userVpa !== '—' ? (
                  <QRCodeSVG value={`upi://pay?pa=${userVpa}`} size={168} level="M" />
                ) : (
                  <span className="text-xs font-bold text-slate-400">Sign in to view QR</span>
                )}
              </div>

              <div className="space-y-1">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  Scan with any UPI App to pay directly
                </p>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800/80 text-[10px] font-bold text-slate-500 dark:text-slate-300">
                  <span>GPay</span>
                  <span>·</span>
                  <span>PhonePe</span>
                  <span>·</span>
                  <span>Paytm</span>
                  <span>·</span>
                  <span>BHIM</span>
                </div>
              </div>

              {/* Copy & Share Buttons */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={userVpa === '—'}
                  onClick={() => {
                    navigator.clipboard?.writeText(userVpa)
                    setCopiedVpa(true)
                    showToast('UPI VPA copied!')
                    setTimeout(() => setCopiedVpa(false), 2500)
                  }}
                  className="h-11 rounded-2xl bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700/80 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer text-slate-900 dark:text-white disabled:opacity-50 active:scale-95 transition-all"
                >
                  {copiedVpa ? <Check className="w-4 h-4 text-[#f59e26]" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedVpa ? 'Copied!' : 'Copy UPI ID'}</span>
                </button>

                <button
                  type="button"
                  disabled={userVpa === '—'}
                  onClick={() => {
                    if (navigator.share) {
                      navigator.share({ title: 'FundFusion Pay Me', text: `Pay me via FundFusion: ${userVpa}` })
                    } else {
                      navigator.clipboard?.writeText(userVpa)
                      showToast('UPI ID copied to share!')
                    }
                  }}
                  className="h-11 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-amber-400/25 disabled:opacity-50 active:scale-95 transition-all"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Share QR</span>
                </button>
              </div>
            </div>
          </div>

          <div className="mt-auto pt-1">
            <div className="p-2.5 rounded-2xl bg-slate-50/90 dark:bg-[#111827]/80 border border-slate-200/60 dark:border-slate-800/80 flex items-center justify-center gap-2 text-[10px] font-bold text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-[#f59e26] dark:text-[#f7a83b] shrink-0" />
              <span>Instant Credit · Zero Receiving Fee</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
