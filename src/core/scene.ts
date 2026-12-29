import * as THREE from 'three'
import { RenderBudget, type QualityTier } from './budget'

export interface SceneRig {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  sun: THREE.DirectionalLight
  budget: RenderBudget
  updateShadowIfNeeded(center: THREE.Vector3, span: number, force?: boolean): void
  dispose(): void
}

export interface SceneRigCallbacks {
  onContextLost?: () => void
  onContextRestored?: () => void
}

const SKY_COLOR = 0xcde0f2
const FOG_COLOR = 0xd5e4ef
const FOG_DENSITY = 0.00075

const HEMI_SKY_COLOR = 0xdcebff
const HEMI_GROUND_COLOR = 0x7b8c6e
const HEMI_INTENSITY = 0.95

const SUN_COLOR = 0xfff3de
const SUN_INTENSITY = 2.2
const SUN_DIRECTION = new THREE.Vector3(0.45, 0.82, 0.35).normalize()

const SHADOW_MOVE_RATIO = 0.25
const SHADOW_SPAN_CHANGE_RATIO = 0.15

const CAMERA_NEAR = 0.5
const CAMERA_FAR = 6500

function computeFov(width: number, height: number): number {
  return width / Math.max(1, height) < 1 ? 58 : 50
}

function readViewportSize(canvas: HTMLCanvasElement): {
  width: number
  height: number
  dpr: number
} {
  const width = Math.max(1, canvas.clientWidth || window.innerWidth || 1280)
  const height = Math.max(1, canvas.clientHeight || window.innerHeight || 720)
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  return { width, height, dpr }
}

function acquireWebGL2Context(
  canvas: HTMLCanvasElement,
  antialias: boolean,
): WebGL2RenderingContext {
  let gl: WebGL2RenderingContext | null = null
  try {
    gl = canvas.getContext('webgl2', {
      antialias,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
    })
  } catch {
    gl = null
  }
  if (!gl || gl.getContextAttributes() === null) {
    throw new Error(
      '当前浏览器不支持 WebGL2，无法渲染三维校园。请使用最新版 Chrome、Edge、Safari 或更新微信内置浏览器后重试。',
    )
  }
  return gl
}

/**
 * 装配 WebGL2 渲染器、晴朗山麓大气雾、太阳方向光（按阈值手动更新阴影）、
 * 半球环境光及自适应渲染预算控制器。
 */
export function createSceneRig(
  canvas: HTMLCanvasElement,
  initialQuality: QualityTier = 'high',
  callbacks?: SceneRigCallbacks,
): SceneRig {
  const gl = acquireWebGL2Context(canvas, initialQuality === 'high')

  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl,
    antialias: initialQuality === 'high',
    powerPreference: 'high-performance',
  })
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(SKY_COLOR)
  scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY)

  const initialSize = readViewportSize(canvas)
  const camera = new THREE.PerspectiveCamera(
    computeFov(initialSize.width, initialSize.height),
    initialSize.width / initialSize.height,
    CAMERA_NEAR,
    CAMERA_FAR,
  )

  const hemiLight = new THREE.HemisphereLight(
    HEMI_SKY_COLOR,
    HEMI_GROUND_COLOR,
    HEMI_INTENSITY,
  )
  scene.add(hemiLight)

  const sun = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY)
  sun.castShadow = true
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.04
  sun.shadow.camera.near = 10
  sun.shadow.camera.far = 1600
  sun.position.copy(SUN_DIRECTION).multiplyScalar(600)
  scene.add(sun)
  scene.add(sun.target)

  renderer.setSize(initialSize.width, initialSize.height, false)

  const budget = new RenderBudget({
    target: {
      setPixelRatio(ratio: number) {
        renderer.setPixelRatio(ratio)
      },
      setShadowMapSize(size: number) {
        if (sun.shadow.map) {
          sun.shadow.map.dispose()
          sun.shadow.map = null
        }
        sun.shadow.mapSize.set(size, size)
        renderer.shadowMap.needsUpdate = true
      },
    },
    devicePixelRatio: initialSize.dpr,
    width: initialSize.width,
    height: initialSize.height,
    initialQuality,
  })

  const lastShadowCenter = new THREE.Vector3()
  let hasShadowCenter = false
  let lastShadowSpan = 0

  function updateShadowIfNeeded(center: THREE.Vector3, span: number, force = false): void {
    if (
      !Number.isFinite(span) ||
      span <= 0 ||
      !Number.isFinite(center.x) ||
      !Number.isFinite(center.y) ||
      !Number.isFinite(center.z)
    ) {
      return
    }

    const movedTooFar =
      !hasShadowCenter || center.distanceTo(lastShadowCenter) >= span * SHADOW_MOVE_RATIO
    const spanChanged =
      !hasShadowCenter ||
      Math.abs(span - lastShadowSpan) / Math.max(1, lastShadowSpan) >= SHADOW_SPAN_CHANGE_RATIO

    if (!force && !movedTooFar && !spanChanged) {
      return
    }

    const half = span * 0.5
    sun.shadow.camera.left = -half
    sun.shadow.camera.right = half
    sun.shadow.camera.top = half
    sun.shadow.camera.bottom = -half
    sun.shadow.camera.near = 10
    sun.shadow.camera.far = Math.max(span * 3.5, 500)
    sun.shadow.camera.updateProjectionMatrix()

    sun.target.position.copy(center)
    sun.position.copy(center).addScaledVector(SUN_DIRECTION, Math.max(span * 1.5, 220))
    sun.target.updateMatrixWorld()
    sun.updateMatrixWorld()

    lastShadowCenter.copy(center)
    lastShadowSpan = span
    hasShadowCenter = true
    renderer.shadowMap.needsUpdate = true
  }

  function handleResize(): void {
    const next = readViewportSize(canvas)
    camera.fov = computeFov(next.width, next.height)
    camera.aspect = next.width / next.height
    camera.updateProjectionMatrix()
    renderer.setSize(next.width, next.height, false)
    budget.resize(next.width, next.height, next.dpr)
  }

  function handleContextLost(ev: Event): void {
    ev.preventDefault()
    callbacks?.onContextLost?.()
  }

  function handleContextRestored(): void {
    renderer.shadowMap.needsUpdate = true
    callbacks?.onContextRestored?.()
  }

  window.addEventListener('resize', handleResize)
  canvas.addEventListener('webglcontextlost', handleContextLost)
  canvas.addEventListener('webglcontextrestored', handleContextRestored)

  let disposed = false
  function dispose(): void {
    if (disposed) {
      return
    }
    disposed = true
    window.removeEventListener('resize', handleResize)
    canvas.removeEventListener('webglcontextlost', handleContextLost)
    canvas.removeEventListener('webglcontextrestored', handleContextRestored)
    if (sun.shadow.map) {
      sun.shadow.map.dispose()
      sun.shadow.map = null
    }
    sun.dispose()
    hemiLight.dispose()
    renderer.dispose()
  }

  return {
    renderer,
    scene,
    camera,
    sun,
    budget,
    updateShadowIfNeeded,
    dispose,
  }
}
