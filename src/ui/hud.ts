import {
  Compass,
  Footprints,
  Landmark,
  Layers,
  Map as MapIcon,
  MapPin,
  RotateCcw,
  Satellite,
  Sparkles,
  X,
  Zap,
  createElement,
} from 'lucide'
import type { BuiltCampus } from '../builders/campus.ts'
import type { RenderBudget, QualityTier } from '../core/budget.ts'
import type { LandmarkAnchor, LandmarkId } from '../core/campus-schema.ts'
import type { DevOverlay } from '../core/dev-overlay.ts'
import type { NavMode, Navigator } from '../core/navigation.ts'
import type { mountMinimap } from './minimap.ts'

export interface HudOptions {
  navigator: Navigator
  budget: RenderBudget
  campus: BuiltCampus
  devOverlay: DevOverlay | null
  minimap: ReturnType<typeof mountMinimap>
  landmarks: LandmarkAnchor[]
  initialPinsVisible?: boolean
  onTogglePins?: () => void
  onSelectLandmark?: (id: LandmarkId) => void
  onWalkLandmark?: (id: LandmarkId) => void
  onResetView?: () => void
  onQualityChange?: (quality: QualityTier) => void
  onDrawerOpenChange?: (open: boolean) => void
  onSetAuditMode?: (enabled: boolean) => void
}

function makeIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode)
  el.setAttribute('width', '16')
  el.setAttribute('height', '16')
  el.setAttribute('stroke-width', '2')
  el.setAttribute('aria-hidden', 'true')
  return el
}

function createToolbarButton(opts: {
  id?: string
  label: string
  shortcut?: string
  title: string
  icon: Parameters<typeof createElement>[0]
}): {
  button: HTMLButtonElement
  setContent: (icon: Parameters<typeof createElement>[0], label: string) => void
} {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'hud-btn'
  if (opts.id) button.id = opts.id
  button.title = opts.title
  button.setAttribute('aria-label', opts.title)

  const iconSlot = document.createElement('span')
  iconSlot.className = 'hud-btn__icon'
  iconSlot.appendChild(makeIcon(opts.icon))

  const labelEl = document.createElement('span')
  labelEl.className = 'hud-btn__label'
  labelEl.textContent = opts.label

  button.append(iconSlot, labelEl)

  if (opts.shortcut) {
    const kbd = document.createElement('kbd')
    kbd.className = 'hud-btn__kbd'
    kbd.textContent = opts.shortcut
    button.appendChild(kbd)
  }

  return {
    button,
    setContent(nextIcon, nextLabel) {
      iconSlot.textContent = ''
      iconSlot.appendChild(makeIcon(nextIcon))
      labelEl.textContent = nextLabel
    },
  }
}

/**
 * 挂载清爽玻璃态中文 HUD：顶部工具条、地标快捷抽屉及仅开发态校准开关。
 */
export function mountHud(opts: HudOptions): void {
  const { navigator, budget, campus, devOverlay, minimap, landmarks } = opts
  const topbar = document.querySelector<HTMLElement>('.topbar')
  if (!topbar) {
    throw new Error('未找到 .topbar 容器元素')
  }

  const toolbar = document.createElement('nav')
  toolbar.className = 'hud-toolbar'
  toolbar.setAttribute('aria-label', '校园漫游工具条')

  // 1. 俯瞰 / 步行切换（F）
  const modeCtrl = createToolbarButton({
    label: '步行',
    shortcut: 'F',
    title: '切换俯瞰或第一人称步行视角 (F)',
    icon: Footprints,
  })
  const syncModeUi = (mode: NavMode): void => {
    const isWalk = mode === 'walk'
    modeCtrl.setContent(isWalk ? Compass : Footprints, isWalk ? '俯瞰' : '步行')
    modeCtrl.button.classList.toggle('is-active', isWalk)
    modeCtrl.button.setAttribute('aria-pressed', isWalk ? 'true' : 'false')
    modeCtrl.button.title = isWalk ? '切回俯瞰视角 (F)' : '切换步行视角 (F)'
    modeCtrl.button.setAttribute('aria-label', modeCtrl.button.title)
  }
  syncModeUi(navigator.mode)
  modeCtrl.button.addEventListener('click', () => {
    const next: NavMode = navigator.mode === 'walk' ? 'aerial' : 'walk'
    navigator.setMode(next)
    syncModeUi(navigator.mode)
  })
  window.addEventListener('nsu:nav-mode', (ev) => {
    const detail = (ev as CustomEvent<NavMode>).detail
    if (detail === 'aerial' || detail === 'walk') {
      syncModeUi(detail)
    }
  })

  // 2. 高 / 低画质切换
  const qualityCtrl = createToolbarButton({
    label: '高画质',
    title: '切换高/低渲染画质',
    icon: Sparkles,
  })
  const syncQualityUi = (quality: QualityTier): void => {
    const isLow = quality === 'low'
    qualityCtrl.setContent(isLow ? Zap : Sparkles, isLow ? '低画质' : '高画质')
    qualityCtrl.button.classList.toggle('is-active', isLow)
    qualityCtrl.button.setAttribute('aria-pressed', isLow ? 'true' : 'false')
  }
  syncQualityUi(budget.quality)
  qualityCtrl.button.addEventListener('click', () => {
    const next: QualityTier = budget.quality === 'high' ? 'low' : 'high'
    budget.setQuality(next)
    syncQualityUi(budget.quality)
    opts.onQualityChange?.(budget.quality)
  })

  // 3. 地标图钉开关（L）
  const pinsCtrl = createToolbarButton({
    label: '地标图钉',
    shortcut: 'L',
    title: '显示或隐藏 3D 地标图钉 (L)',
    icon: MapPin,
  })
  const syncPinsUi = (enabled: boolean): void => {
    pinsCtrl.button.classList.toggle('is-active', enabled)
    pinsCtrl.button.setAttribute('aria-pressed', enabled ? 'true' : 'false')
  }
  syncPinsUi(opts.initialPinsVisible ?? true)
  pinsCtrl.button.addEventListener('click', () => {
    opts.onTogglePins?.()
  })
  window.addEventListener('nsu:pins-change', (ev) => {
    syncPinsUi(Boolean((ev as CustomEvent<boolean>).detail))
  })

  // 4. 地图搜楼（M）
  const mapCtrl = createToolbarButton({
    label: '地图搜楼',
    shortcut: 'M',
    title: '打开校园地图与楼名搜索 (M)',
    icon: MapIcon,
  })
  mapCtrl.button.addEventListener('click', () => {
    minimap.toggle()
  })

  // 4. 回到全景（R）
  const resetCtrl = createToolbarButton({
    label: '全景',
    shortcut: 'R',
    title: '回到校园全景俯瞰 (R)',
    icon: RotateCcw,
  })
  resetCtrl.button.addEventListener('click', () => {
    if (opts.onResetView) {
      opts.onResetView()
    } else {
      navigator.applyUrlParams('')
    }
    syncModeUi(navigator.mode)
  })

  // 6. 地标快捷抽屉
  const drawerCtrl = createToolbarButton({
    label: '地标',
    title: '打开校园地标快捷导航',
    icon: Landmark,
  })

  toolbar.append(
    modeCtrl.button,
    qualityCtrl.button,
    pinsCtrl.button,
    mapCtrl.button,
    resetCtrl.button,
    drawerCtrl.button,
  )
  topbar.appendChild(toolbar)

  // 地标快捷抽屉
  const drawer = document.createElement('aside')
  drawer.className = 'landmark-drawer'
  drawer.hidden = true
  drawer.setAttribute('aria-label', '校园地标导航抽屉')

  const drawerHead = document.createElement('div')
  drawerHead.className = 'landmark-drawer__head'

  const drawerTitle = document.createElement('span')
  drawerTitle.className = 'landmark-drawer__title'
  drawerTitle.textContent = `校园地标（${landmarks.length}）`

  const drawerClose = document.createElement('button')
  drawerClose.type = 'button'
  drawerClose.className = 'landmark-drawer__close'
  drawerClose.setAttribute('aria-label', '收起地标抽屉')
  drawerClose.appendChild(makeIcon(X))

  drawerHead.append(drawerTitle, drawerClose)

  const drawerList = document.createElement('ul')
  drawerList.className = 'landmark-drawer__list'

  const setDrawerOpen = (open: boolean): void => {
    const wasOpen = !drawer.hidden
    if (open) {
      minimap.close()
    }
    drawer.hidden = !open
    drawerCtrl.button.classList.toggle('is-active', open)
    drawerCtrl.button.setAttribute('aria-expanded', open ? 'true' : 'false')
    if (wasOpen !== open) {
      opts.onDrawerOpenChange?.(open)
    }
  }
  setDrawerOpen(false)

  for (const lm of landmarks) {
    const li = document.createElement('li')
    li.className = 'landmark-drawer__item'

    const flyBtn = document.createElement('button')
    flyBtn.type = 'button'
    flyBtn.className = 'landmark-drawer__fly'

    const dot = document.createElement('span')
    dot.className = lm.tier === 'hero' ? 'landmark-dot is-hero' : 'landmark-dot'

    const textWrap = document.createElement('span')
    textWrap.className = 'landmark-drawer__text'

    const nameSpan = document.createElement('span')
    nameSpan.className = 'landmark-drawer__name'
    nameSpan.textContent = lm.name

    textWrap.appendChild(nameSpan)
    if (lm.aliases.length > 0) {
      const aliasSpan = document.createElement('span')
      aliasSpan.className = 'landmark-drawer__alias'
      aliasSpan.textContent = lm.aliases.slice(0, 2).join(' · ')
      textWrap.appendChild(aliasSpan)
    }

    flyBtn.append(dot, textWrap)
    flyBtn.addEventListener('click', (ev) => {
      if (ev.shiftKey) {
        if (opts.onWalkLandmark) opts.onWalkLandmark(lm.id)
        else navigator.flyToLandmark(lm.id, true)
      } else if (opts.onSelectLandmark) {
        opts.onSelectLandmark(lm.id)
      } else {
        navigator.flyToLandmark(lm.id, false)
      }
      setDrawerOpen(false)
    })

    const walkBtn = document.createElement('button')
    walkBtn.type = 'button'
    walkBtn.className = 'landmark-drawer__walk'
    walkBtn.title = `步行前往 ${lm.name}`
    walkBtn.setAttribute('aria-label', `步行前往 ${lm.name}`)
    walkBtn.appendChild(makeIcon(Footprints))
    walkBtn.addEventListener('click', () => {
      if (opts.onWalkLandmark) opts.onWalkLandmark(lm.id)
      else navigator.flyToLandmark(lm.id, true)
      setDrawerOpen(false)
    })

    li.append(flyBtn, walkBtn)
    drawerList.appendChild(li)
  }

  drawer.append(drawerHead, drawerList)
  document.body.appendChild(drawer)

  drawerCtrl.button.addEventListener('click', () => {
    setDrawerOpen(drawer.hidden)
  })
  drawerClose.addEventListener('click', () => {
    setDrawerOpen(false)
  })
  window.addEventListener('nsu:escape', () => {
    setDrawerOpen(false)
  })
  window.addEventListener('nsu:minimap-open', (ev) => {
    if ((ev as CustomEvent<boolean>).detail === true) {
      setDrawerOpen(false)
    }
  })

  // 底部轻量操作提示（仅桌面非触控环境展示）
  const hintBar = document.createElement('div')
  hintBar.className = 'hud-hint'
  hintBar.textContent = '拖拽旋转 · 右键平移 · 滚轮缩放 · 双击地面步行 · WASD 移动 · Shift 加速'
  document.body.appendChild(hintBar)

  // 仅开发态显示的校准开关（生产构建死代码消除，避免泄漏开发工具与 refs/ 路径）
  if (import.meta.env.DEV) {
    const devBar = document.createElement('div')
    devBar.className = 'hud-dev-bar'
    devBar.setAttribute('aria-label', '开发校准开关')

    let auditEnabled = false
    const auditBtn = createToolbarButton({
      label: '层数审核着色',
      title: '切换估算层数建筑高亮审核着色',
      icon: Layers,
    })
    auditBtn.button.classList.add('hud-btn--compact')
    auditBtn.button.addEventListener('click', () => {
      auditEnabled = !auditEnabled
      if (opts.onSetAuditMode) {
        opts.onSetAuditMode(auditEnabled)
      } else {
        campus.setAuditMode(auditEnabled)
      }
      auditBtn.button.classList.toggle('is-active', auditEnabled)
      auditBtn.button.setAttribute('aria-pressed', auditEnabled ? 'true' : 'false')
    })
    devBar.appendChild(auditBtn.button)

    if (devOverlay) {
      let satVisible = true
      const satBtn = createToolbarButton({
        label: '卫星底图叠层',
        title: '切换本地开发卫星底图叠层显示',
        icon: Satellite,
      })
      satBtn.button.classList.add('hud-btn--compact', 'is-active')
      satBtn.button.setAttribute('aria-pressed', 'true')
      satBtn.button.addEventListener('click', () => {
        satVisible = !satVisible
        devOverlay.setVisible(satVisible)
        satBtn.button.classList.toggle('is-active', satVisible)
        satBtn.button.setAttribute('aria-pressed', satVisible ? 'true' : 'false')
      })
      devBar.appendChild(satBtn.button)
    }

    document.body.appendChild(devBar)
  }
}
