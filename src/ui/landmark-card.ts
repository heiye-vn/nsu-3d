import type { LandmarkId } from '../core/campus-schema.ts'
import type { LandmarkCard, Viewpoint } from '../landmarks/types.ts'

export interface LandmarkCardHandle {
  show(
    id: LandmarkId,
    card: LandmarkCard,
    viewpoints: Viewpoint[],
    activeViewpointId?: string,
  ): void
  hide(): void
  isOpen(): boolean
  dispose(): void
}

function createIconSvg(pathNodes: Array<Record<string, string>>): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '15')
  svg.setAttribute('height', '15')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < pathNodes.length; i++) {
    const attrs = pathNodes[i]
    const el = document.createElementNS(ns, attrs.tag)
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'tag') continue
      el.setAttribute(k, v)
    }
    svg.appendChild(el)
  }
  return svg
}

/**
 * 挂载玻璃态地标导览简介卡片（支持多机位 viewpoint 切换与落地步行，严格零 innerHTML）。
 */
export function mountLandmarkCard(opts: {
  container: HTMLElement
  onSelectViewpoint: (vp: Viewpoint) => void
  onWalkHere: (id: LandmarkId) => void
  onClose?: () => void
}): LandmarkCardHandle {
  const { container, onSelectViewpoint, onWalkHere, onClose } = opts

  let open = false
  let currentId: LandmarkId | null = null
  let disposed = false
  let vpCleanup: Array<() => void> = []

  const root = document.createElement('aside')
  root.className = 'landmark-card'
  root.hidden = true
  root.setAttribute('aria-label', '地标导览简介卡片')

  const head = document.createElement('div')
  head.className = 'landmark-card__head'

  const tierBadge = document.createElement('span')
  tierBadge.className = 'landmark-card__tier'

  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'landmark-card__close'
  closeBtn.setAttribute('aria-label', '关闭导览卡片')
  closeBtn.title = '关闭 (Esc)'
  closeBtn.appendChild(
    createIconSvg([
      { tag: 'path', d: 'M18 6 6 18' },
      { tag: 'path', d: 'm6 6 12 12' },
    ]),
  )

  head.append(tierBadge, closeBtn)

  const titleEl = document.createElement('h2')
  titleEl.className = 'landmark-card__title'

  const subtitleEl = document.createElement('p')
  subtitleEl.className = 'landmark-card__subtitle'

  const introEl = document.createElement('p')
  introEl.className = 'landmark-card__intro'

  const highlightsList = document.createElement('ul')
  highlightsList.className = 'landmark-card__highlights'

  const vpSection = document.createElement('div')
  vpSection.className = 'landmark-card__viewpoints'

  const vpLabel = document.createElement('span')
  vpLabel.className = 'landmark-card__section-label'
  vpLabel.textContent = '视角切换'

  const vpRow = document.createElement('div')
  vpRow.className = 'landmark-card__vp-list'
  vpSection.append(vpLabel, vpRow)

  const actionsRow = document.createElement('div')
  actionsRow.className = 'landmark-card__actions'

  const walkBtn = document.createElement('button')
  walkBtn.type = 'button'
  walkBtn.className = 'landmark-card__walk-btn'
  walkBtn.appendChild(
    createIconSvg([
      { tag: 'path', d: 'M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z' },
      { tag: 'path', d: 'M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z' },
    ]),
  )
  const walkLabel = document.createElement('span')
  walkLabel.textContent = '落地步行'
  walkBtn.appendChild(walkLabel)

  actionsRow.appendChild(walkBtn)

  root.append(head, titleEl, subtitleEl, introEl, highlightsList, vpSection, actionsRow)
  container.appendChild(root)

  const clearViewpointListeners = (): void => {
    for (let i = 0; i < vpCleanup.length; i++) {
      vpCleanup[i]()
    }
    vpCleanup = []
  }

  const hide = (): void => {
    if (disposed || !open) return
    open = false
    currentId = null
    root.hidden = true
    onClose?.()
  }

  const handleCloseClick = (): void => {
    hide()
  }

  const handleWalkClick = (): void => {
    if (disposed || currentId === null) return
    onWalkHere(currentId)
  }

  closeBtn.addEventListener('click', handleCloseClick)
  walkBtn.addEventListener('click', handleWalkClick)

  return {
    show(
      id: LandmarkId,
      card: LandmarkCard,
      viewpoints: Viewpoint[],
      activeViewpointId?: string,
    ): void {
      if (disposed) return
      currentId = id

      const isHero = card.tier === 'hero'
      tierBadge.textContent = isHero ? '核心地标' : '中精地标'
      tierBadge.classList.toggle('is-hero', isHero)
      tierBadge.classList.toggle('is-medium', !isHero)

      titleEl.textContent = card.title
      subtitleEl.textContent = card.subtitle
      subtitleEl.hidden = card.subtitle.trim().length === 0
      introEl.textContent = card.intro

      highlightsList.textContent = ''
      const hasHighlights = card.highlights.length > 0
      highlightsList.hidden = !hasHighlights
      for (let i = 0; i < card.highlights.length; i++) {
        const chip = document.createElement('li')
        chip.className = 'landmark-card__chip'
        chip.textContent = card.highlights[i]
        highlightsList.appendChild(chip)
      }

      clearViewpointListeners()
      vpRow.textContent = ''
      if (viewpoints.length === 0) {
        vpSection.hidden = true
      } else {
        vpSection.hidden = false
        const hasMatch =
          activeViewpointId !== undefined &&
          viewpoints.some((vp) => vp.id === activeViewpointId)
        const initialActiveId = hasMatch ? activeViewpointId : viewpoints[0].id
        const vpButtons: Array<{ id: string; button: HTMLButtonElement }> = []

        for (let i = 0; i < viewpoints.length; i++) {
          const vp = viewpoints[i]
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.className = 'landmark-card__vp-btn'
          btn.setAttribute('data-viewpoint-id', vp.id)
          const isActive = vp.id === initialActiveId
          btn.classList.toggle('is-active', isActive)
          btn.setAttribute('aria-pressed', isActive ? 'true' : 'false')
          btn.textContent = vp.label

          const onClick = (): void => {
            if (disposed) return
            for (let j = 0; j < vpButtons.length; j++) {
              const item = vpButtons[j]
              const active = item.id === vp.id
              item.button.classList.toggle('is-active', active)
              item.button.setAttribute('aria-pressed', active ? 'true' : 'false')
            }
            onSelectViewpoint(vp)
          }
          btn.addEventListener('click', onClick)
          vpCleanup.push(() => btn.removeEventListener('click', onClick))
          vpButtons.push({ id: vp.id, button: btn })
          vpRow.appendChild(btn)
        }
      }

      open = true
      root.hidden = false
    },
    hide,
    isOpen(): boolean {
      return open
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      clearViewpointListeners()
      closeBtn.removeEventListener('click', handleCloseClick)
      walkBtn.removeEventListener('click', handleWalkClick)
      root.remove()
    },
  }
}
