import * as THREE from 'three'
import {
  addBench,
  addCurtainWallBlock,
  addEntranceCanopy,
  addLampPost,
  addSignBoard,
} from '../builders/architectural.ts'
import { addStoneSteps } from '../builders/chuanxi.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const SOVO_COLORS = {
  plinthDark: 0x3b434b,
  plinthStone: 0xc9ccd0,
  wallWhite: 0xf0f2f4,
  wallGray: 0xd5dade,
  wallDark: 0x323a42,
  glass: 0x375f78,
  glassDeep: 0x294a60,
  glassRail: 0x7da6bd,
  mullion: 0x4c5660,
  canopyGlass: 0x6f98b0,
  accentOrange: 0xeb7a2e,
  accentTeal: 0x1b9aaa,
  terraceDeck: 0x8e6b48,
  soil: 0x4c4136,
  hedgeDark: 0x3c6640,
  hedgeLight: 0x52804c,
} as const

interface BoxBetweenOptions {
  lx: number
  lz: number
  bottomY: number
  topY: number
  w: number
  d: number
  material: number
}

interface StrokeSpec {
  pts: Array<[number, number]>
  width: number
}

/**
 * 构建 3D 立体 “SOVO” 字母轮廓几何体（居中于局部原点，面向 +Z，厚度 depth）。
 */
function buildSovoLetterGroup(opts: {
  ctx: Parameters<Landmark['build']>[0]['ctx']
  centerX: number
  bottomY: number
  cz: number
  letterH: number
  depth: number
  material: number
  backingMaterial: number
  disposables: THREE.BufferGeometry[]
}): void {
  const { ctx, centerX, bottomY, cz, letterH, depth, material, backingMaterial, disposables } = opts
  const letterW = letterH * 0.72
  const gap = letterH * 0.28
  const stroke = letterH * 0.17
  const totalW = letterW * 4 + gap * 3

  // 背后浅白金属支撑横梁与背框
  ctx.box({
    x: centerX,
    y: bottomY + letterH * 0.5,
    z: cz - depth * 0.5 - 0.08,
    w: totalW + 0.9,
    h: 0.24,
    d: 0.18,
    material: backingMaterial,
  })
  ctx.box({
    x: centerX,
    y: bottomY + 0.12,
    z: cz - depth * 0.5 - 0.08,
    w: totalW + 0.9,
    h: 0.24,
    d: 0.2,
    material: SOVO_COLORS.wallDark,
  })

  const makeBarMesh = (barOpts: {
    lx: number
    ly: number
    lz: number
    w: number
    h: number
    d: number
    rotZ?: number
    mat: number
  }): void => {
    const geom = new THREE.BoxGeometry(barOpts.w, barOpts.h, barOpts.d)
    if (barOpts.rotZ) {
      geom.rotateZ(barOpts.rotZ)
    }
    ctx.mesh(geom, barOpts.mat, { x: barOpts.lx, y: barOpts.ly, z: barOpts.lz })
    disposables.push(geom)
  }

  const addStroke = (strokeOpts: { ox: number; strokes: StrokeSpec[] }): void => {
    const { ox, strokes } = strokeOpts
    for (const s of strokes) {
      for (let i = 0; i < s.pts.length - 1; i++) {
        const [x0, y0] = s.pts[i]
        const [x1, y1] = s.pts[i + 1]
        const dx = (x1 - x0) * letterW
        const dy = (y1 - y0) * letterH
        const len = Math.hypot(dx, dy)
        if (len < 1e-4) continue
        const mx = ox + ((x0 + x1) * 0.5 - 0.5) * letterW
        const my = bottomY + (y0 + y1) * 0.5 * letterH
        const ang = Math.atan2(dy, dx)
        makeBarMesh({
          lx: mx,
          ly: my,
          lz: cz,
          w: len + s.width * 0.45,
          h: s.width,
          d: depth,
          rotZ: ang,
          mat: material,
        })
        makeBarMesh({
          lx: mx,
          ly: my,
          lz: cz - depth * 0.35,
          w: len + s.width * 0.65,
          h: s.width + 0.08,
          d: depth * 0.42,
          rotZ: ang,
          mat: backingMaterial,
        })
      }
    }
  }

  const letters: Array<{ glyph: 'S' | 'O' | 'V'; ox: number }> = [
    { glyph: 'S', ox: centerX - totalW * 0.5 + letterW * 0.5 },
    { glyph: 'O', ox: centerX - totalW * 0.5 + letterW * 1.5 + gap },
    { glyph: 'V', ox: centerX - totalW * 0.5 + letterW * 2.5 + gap * 2 },
    { glyph: 'O', ox: centerX - totalW * 0.5 + letterW * 3.5 + gap * 3 },
  ]

  for (const item of letters) {
    if (item.glyph === 'S') {
      addStroke({
        ox: item.ox,
        strokes: [
          {
            width: stroke,
            pts: [
              [0.92, 0.88],
              [0.12, 0.88],
              [0.12, 0.52],
              [0.88, 0.52],
              [0.88, 0.12],
              [0.08, 0.12],
            ],
          },
        ],
      })
    } else if (item.glyph === 'O') {
      addStroke({
        ox: item.ox,
        strokes: [
          {
            width: stroke,
            pts: [
              [0.12, 0.12],
              [0.88, 0.12],
              [0.88, 0.88],
              [0.12, 0.88],
              [0.12, 0.12],
            ],
          },
        ],
      })
    } else {
      addStroke({
        ox: item.ox,
        strokes: [
          {
            width: stroke,
            pts: [
              [0.06, 0.92],
              [0.5, 0.08],
              [0.94, 0.92],
            ],
          },
        ],
      })
    }
  }
}

export const sovoLandmark: Landmark = {
  id: 'sovo',
  card: {
    title: 'SOVO 创新创业中心',
    subtitle: 'B5 · 双创实践与孵化基地',
    tier: 'hero',
    intro:
      '学校标志性现代工业极简风格双创大楼，四层错落灰白体量结合大面积通透落地玻璃幕墙，配以活力橙与科技青飘带线条、宽阔入口玻璃雨棚及开放式屋顶露台，立体 “SOVO” 标识彰显创新创业精神。',
    highlights: [
      '错落四层灰白极简工业风幕墙体量',
      '活力橙与科技青双创主题色彩飘带',
      '屋顶开放式露台围栏与立体 SOVO 标识',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 1.5
    const plinthTopY = baseY + 0.85

    const mainZ = -3.0
    const mainW = 50.4
    const mainD = 58.0
    const mainH = 14.4
    const roofY = plinthTopY + mainH

    const atriumZ = 29.3
    const atriumW = 34.0
    const atriumD = 10.6
    const atriumH = 11.2
    const atriumFrontZ = atriumZ + atriumD * 0.5 // 34.6
    const terraceY = plinthTopY + atriumH

    const addBoxBetween = (boxOpts: BoxBetweenOptions): void => {
      const h = Math.max(0.05, boxOpts.topY - boxOpts.bottomY)
      ctx.box({
        x: boxOpts.lx,
        y: boxOpts.bottomY + h * 0.5,
        z: boxOpts.lz,
        w: boxOpts.w,
        h,
        d: boxOpts.d,
        material: boxOpts.material,
      })
    }

    // 主体基座与前厅延伸入口平台（实心下探至 minGroundY - 1.5）
    addBoxBetween({
      lx: 0,
      lz: mainZ,
      bottomY: foundationY,
      topY: baseY + 0.35,
      w: 54.4,
      d: 62.0,
      material: SOVO_COLORS.plinthDark,
    })
    addBoxBetween({
      lx: 0,
      lz: mainZ,
      bottomY: baseY + 0.35,
      topY: plinthTopY,
      w: 53.6,
      d: 61.2,
      material: SOVO_COLORS.plinthStone,
    })
    // 入口延伸平台（18.8 m × 5.0 m，覆盖 z ∈ [34.2, 39.2]，实心承托雨棚双柱）
    addBoxBetween({
      lx: 0,
      lz: 36.7,
      bottomY: foundationY,
      topY: plinthTopY,
      w: 18.8,
      d: 5.0,
      material: SOVO_COLORS.plinthStone,
    })
    addBoxBetween({
      lx: 0,
      lz: 36.7,
      bottomY: foundationY,
      topY: baseY + 0.35,
      w: 19.2,
      d: 5.4,
      material: SOVO_COLORS.plinthDark,
    })

    // 4 层现代工业极简主幕墙体量
    addCurtainWallBlock(ctx, {
      x: 0,
      z: mainZ,
      baseY: plinthTopY,
      width: mainW,
      depth: mainD,
      height: mainH,
      floors: 4,
      bayWidth: 3.8,
      glassColor: SOVO_COLORS.glass,
      spandrelColor: SOVO_COLORS.wallWhite,
      mullionColor: SOVO_COLORS.mullion,
      parapetHeight: 0.56,
    })

    // 错落灰白体块框体（北侧高翼与左右工业风实墙包框）
    for (const sx of [-1, 1] as const) {
      addBoxBetween({
        lx: sx * 24.4,
        lz: mainZ - 12.0,
        bottomY: plinthTopY,
        topY: roofY + 1.05,
        w: 5.2,
        d: 34.4,
        material: sx < 0 ? SOVO_COLORS.wallWhite : SOVO_COLORS.wallGray,
      })
      for (const lz of [-24, -14, -4]) {
        addBoxBetween({
          lx: sx * 27.02,
          lz: mainZ + lz,
          bottomY: plinthTopY + 1.2,
          topY: roofY - 1.1,
          w: 0.18,
          d: 2.2,
          material: SOVO_COLORS.glassDeep,
        })
      }
      // 工业钢结构外框竖肋
      addBoxBetween({
        lx: sx * 25.4,
        lz: mainZ + 28.9,
        bottomY: plinthTopY,
        topY: roofY + 0.72,
        w: 1.4,
        d: 0.9,
        material: SOVO_COLORS.wallDark,
      })
    }

    // 南北错落出挑横框体
    addBoxBetween({
      lx: -12.0,
      lz: mainZ - 29.2,
      bottomY: plinthTopY + 7.2,
      topY: roofY + 0.85,
      w: 24.0,
      d: 2.4,
      material: SOVO_COLORS.wallGray,
    })

    // 前置 3 层创客中庭（顶面留作 4 层开放屋顶露台；上下双层基座与主楼基座材质层级对齐，消除顶面共面冲突）
    addBoxBetween({
      lx: 0,
      lz: atriumZ,
      bottomY: foundationY,
      topY: baseY + 0.35,
      w: atriumW + 1.2,
      d: atriumD + 0.8,
      material: SOVO_COLORS.plinthDark,
    })
    addBoxBetween({
      lx: 0,
      lz: atriumZ,
      bottomY: baseY + 0.35,
      topY: plinthTopY,
      w: atriumW + 0.8,
      d: atriumD + 0.5,
      material: SOVO_COLORS.plinthStone,
    })
    addCurtainWallBlock(ctx, {
      x: 0,
      z: atriumZ,
      baseY: plinthTopY,
      width: atriumW,
      depth: atriumD,
      height: atriumH,
      floors: 3,
      bayWidth: 3.6,
      glassColor: SOVO_COLORS.glassDeep,
      spandrelColor: SOVO_COLORS.wallWhite,
      mullionColor: SOVO_COLORS.mullion,
      parapetHeight: 0,
    })
    // 露台木地板铺装与混凝土压边
    addBoxBetween({
      lx: 0,
      lz: atriumZ,
      bottomY: terraceY,
      topY: terraceY + 0.16,
      w: atriumW + 0.5,
      d: atriumD + 0.5,
      material: SOVO_COLORS.wallWhite,
    })
    addBoxBetween({
      lx: 0,
      lz: atriumZ + 0.2,
      bottomY: terraceY + 0.16,
      topY: terraceY + 0.24,
      w: atriumW - 1.2,
      d: atriumD - 1.0,
      material: SOVO_COLORS.terraceDeck,
    })

    // 活力橙与科技青双创主题色彩飘带
    // 橙色 L 型飘带：沿前置中庭二层水平贯穿并在左侧竖向落地
    addBoxBetween({
      lx: -2.0,
      lz: atriumFrontZ + 0.24,
      bottomY: plinthTopY + 4.35,
      topY: plinthTopY + 4.92,
      w: atriumW - 3.0,
      d: 0.42,
      material: SOVO_COLORS.accentOrange,
    })
    addBoxBetween({
      lx: -atriumW * 0.5 - 0.18,
      lz: atriumZ + 2.0,
      bottomY: plinthTopY + 4.35,
      topY: plinthTopY + 4.92,
      w: 0.42,
      d: atriumD - 3.6,
      material: SOVO_COLORS.accentOrange,
    })
    addBoxBetween({
      lx: -atriumW * 0.5 - 0.18,
      lz: atriumFrontZ + 0.22,
      bottomY: plinthTopY,
      topY: plinthTopY + 4.92,
      w: 0.72,
      d: 0.5,
      material: SOVO_COLORS.accentOrange,
    })

    // 科技青飘带：沿前置露台边缘贯穿并在主楼右侧立面竖向上扬
    addBoxBetween({
      lx: 1.5,
      lz: atriumFrontZ + 0.26,
      bottomY: terraceY - 0.42,
      topY: terraceY + 0.22,
      w: atriumW - 2.0,
      d: 0.44,
      material: SOVO_COLORS.accentTeal,
    })
    addBoxBetween({
      lx: atriumW * 0.5 + 0.18,
      lz: atriumZ,
      bottomY: terraceY - 0.42,
      topY: terraceY + 0.22,
      w: 0.44,
      d: atriumD + 0.4,
      material: SOVO_COLORS.accentTeal,
    })
    addBoxBetween({
      lx: mainW * 0.5 + 0.24,
      lz: mainZ + 12.0,
      bottomY: plinthTopY + 11.0,
      topY: plinthTopY + 11.68,
      w: 0.48,
      d: 26.0,
      material: SOVO_COLORS.accentTeal,
    })

    // 屋顶开放式露台玻璃钢框围栏
    const railTopY = terraceY + 1.38
    const railBotY = terraceY + 0.24
    const railFrontZ = atriumFrontZ - 0.18
    addBoxBetween({ lx: 0, lz: railFrontZ, bottomY: railBotY + 0.08, topY: railTopY - 0.08, w: atriumW - 0.8, d: 0.08, material: SOVO_COLORS.glassRail })
    addBoxBetween({ lx: 0, lz: railFrontZ, bottomY: railTopY - 0.08, topY: railTopY, w: atriumW - 0.4, d: 0.16, material: SOVO_COLORS.wallDark })
    for (let px = -16; px <= 16; px += 4) {
      addBoxBetween({ lx: px, lz: railFrontZ, bottomY: railBotY, topY: railTopY, w: 0.14, d: 0.14, material: SOVO_COLORS.wallDark })
    }
    for (const sx of [-1, 1] as const) {
      const rx = sx * (atriumW * 0.5 - 0.2)
      addBoxBetween({ lx: rx, lz: atriumZ + 0.6, bottomY: railBotY + 0.08, topY: railTopY - 0.08, w: 0.08, d: atriumD - 1.6, material: SOVO_COLORS.glassRail })
      addBoxBetween({ lx: rx, lz: atriumZ + 0.6, bottomY: railTopY - 0.08, topY: railTopY, w: 0.16, d: atriumD - 1.2, material: SOVO_COLORS.wallDark })
      for (const rz of [26.2, 29.8, 33.4]) {
        addBoxBetween({ lx: rx, lz: rz, bottomY: railBotY, topY: railTopY, w: 0.14, d: 0.14, material: SOVO_COLORS.wallDark })
      }
      // 露台绿化种植槽
      addBoxBetween({ lx: sx * 12.6, lz: 28.4, bottomY: railBotY, topY: railBotY + 0.48, w: 4.6, d: 1.6, material: SOVO_COLORS.wallGray })
      addBoxBetween({ lx: sx * 12.6, lz: 28.4, bottomY: railBotY + 0.48, topY: railBotY + 0.92, w: 4.1, d: 1.15, material: SOVO_COLORS.hedgeDark })
    }

    // 立体 “SOVO” 标识（立于屋顶露台前沿上方，远近清晰可辨）
    buildSovoLetterGroup({
      ctx,
      centerX: 0,
      bottomY: terraceY + 0.28,
      cz: railFrontZ + 0.32,
      letterH: 2.85,
      depth: 0.44,
      material: SOVO_COLORS.accentOrange,
      backingMaterial: SOVO_COLORS.wallWhite,
      disposables,
    })

    // 屋顶阶梯式双创共享工作室采光天窗
    addBoxBetween({ lx: 0, lz: mainZ - 2.0, bottomY: roofY + 0.35, topY: roofY + 2.8, w: 22.0, d: 16.0, material: SOVO_COLORS.wallWhite })
    addBoxBetween({ lx: 0, lz: mainZ - 2.0, bottomY: roofY + 0.9, topY: roofY + 2.35, w: 22.12, d: 13.0, material: SOVO_COLORS.glassDeep })
    addBoxBetween({ lx: 0, lz: mainZ - 2.0, bottomY: roofY + 2.8, topY: roofY + 3.2, w: 23.2, d: 17.2, material: SOVO_COLORS.wallDark })
    addBoxBetween({ lx: -12.0, lz: mainZ - 2.0, bottomY: roofY + 2.8, topY: roofY + 3.35, w: 1.4, d: 17.2, material: SOVO_COLORS.accentOrange })
    addBoxBetween({ lx: 12.0, lz: mainZ - 2.0, bottomY: roofY + 2.8, topY: roofY + 3.35, w: 1.4, d: 17.2, material: SOVO_COLORS.accentTeal })

    // 入口玻璃雨棚（两柱垫块底标高严格对齐 plinthTopY）
    addEntranceCanopy(ctx, {
      x: 0,
      z: 36.7,
      y: plinthTopY + 4.19,
      width: 14.8,
      depth: 4.2,
      thickness: 0.32,
      roofColor: SOVO_COLORS.canopyGlass,
      trimColor: SOVO_COLORS.wallDark,
      columnColor: SOVO_COLORS.wallDark,
      withColumns: true,
      columnHeight: 3.95,
    })

    // 入口门楣中英文标识牌匾
    addSignBoard(ctx, {
      x: 0,
      y: plinthTopY + 6.45,
      z: atriumFrontZ + 0.32,
      width: 9.8,
      height: 1.48,
      depth: 0.28,
      text: 'SOVO 创新创业中心',
      subtext: 'SOVO INNOVATION & ENTREPRENEURSHIP',
      bgColor: '#24303a',
      fgColor: '#f4f7fa',
      accentColor: '#eb7a2e',
      frameColor: SOVO_COLORS.wallDark,
      disposables,
    })

    // 入口花岗岩踏步（无缝衔接 z = 39.2 平台前缘）
    const stepFrontWorld = localToWorldXZ(placement, 0, 42.2)
    const stepGroundY = Math.min(baseY - 0.05, terrain.heightAt(stepFrontWorld.x, stepFrontWorld.z))
    const stepBaseY = stepGroundY - 0.05
    addStoneSteps(ctx, {
      x: 0,
      z: 40.7,
      baseY: stepBaseY,
      width: 16.4,
      rise: plinthTopY - stepBaseY,
      run: 3.0,
      steps: 6,
      foundationDepth: Math.max(1.2, stepBaseY - foundationY),
      color: SOVO_COLORS.plinthStone,
      cheekWallColor: SOVO_COLORS.plinthDark,
    })

    // 入口两侧极简花坛、木长椅与现代庭院灯
    for (const sx of [-1, 1] as const) {
      const px = sx * 12.6
      const pz = 36.7
      const pw = localToWorldXZ(placement, px, pz)
      const pGround = Math.min(baseY, terrain.heightAt(pw.x, pw.z))
      addBoxBetween({
        lx: px,
        lz: pz,
        bottomY: Math.min(foundationY, pGround - 1.2),
        topY: pGround + 0.62,
        w: 5.2,
        d: 2.8,
        material: SOVO_COLORS.wallGray,
      })
      addBoxBetween({
        lx: px,
        lz: pz,
        bottomY: pGround + 0.52,
        topY: pGround + 0.66,
        w: 4.7,
        d: 2.3,
        material: SOVO_COLORS.soil,
      })
      addBoxBetween({
        lx: px,
        lz: pz,
        bottomY: pGround + 0.66,
        topY: pGround + 1.06,
        w: 4.4,
        d: 2.0,
        material: SOVO_COLORS.hedgeDark,
      })
      addBoxBetween({
        lx: px,
        lz: pz,
        bottomY: pGround + 1.06,
        topY: pGround + 1.28,
        w: 3.4,
        d: 1.3,
        material: SOVO_COLORS.hedgeLight,
      })

      // 在长椅实际坐标及两端/四角采样真实坡面，下设实心石座延伸至最低坡面以下 0.5m，杜绝悬空
      const benchX = sx * 12.4
      const benchZ = 39.2
      const benchLen = 2.4
      const benchPadW = benchLen + 0.36
      const benchPadD = 0.96
      const benchSampleYs = [
        { lx: benchX, lz: benchZ },
        { lx: benchX - benchLen * 0.5, lz: benchZ },
        { lx: benchX + benchLen * 0.5, lz: benchZ },
        { lx: benchX - benchPadW * 0.5, lz: benchZ - benchPadD * 0.5 },
        { lx: benchX + benchPadW * 0.5, lz: benchZ - benchPadD * 0.5 },
        { lx: benchX - benchPadW * 0.5, lz: benchZ + benchPadD * 0.5 },
        { lx: benchX + benchPadW * 0.5, lz: benchZ + benchPadD * 0.5 },
      ].map((pt) => {
        const w = localToWorldXZ(placement, pt.lx, pt.lz)
        return terrain.heightAt(w.x, w.z)
      })
      const benchMinY = Math.min(...benchSampleYs)
      const benchMaxY = Math.max(...benchSampleYs)
      const benchPadTopY = benchMaxY + 0.04
      addBoxBetween({
        lx: benchX,
        lz: benchZ,
        bottomY: benchMinY - 0.5,
        topY: benchPadTopY,
        w: benchPadW,
        d: benchPadD,
        material: SOVO_COLORS.plinthStone,
      })
      addBench(ctx, { x: benchX, z: benchZ, baseY: benchPadTopY, length: benchLen })

      const lx = sx * 9.8
      const lz = 41.2
      const lw = localToWorldXZ(placement, lx, lz)
      addLampPost(ctx, {
        x: lx,
        z: lz,
        baseY: terrain.heightAt(lw.x, lw.z),
        height: 4.0,
        style: 'modern',
      })
    }
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    const minY = placement.minGroundY - 1.5
    const maxY = placement.baseY + 18.5
    const mainCenter = localToWorldXZ(placement, 0, -3.0)
    const atriumCenter = localToWorldXZ(placement, 0, 29.8)
    return [
      {
        kind: 'obb',
        id: 'sovo-main-body',
        x: mainCenter.x,
        z: mainCenter.z,
        halfW: 26.8,
        halfD: 30.0,
        yaw: placement.yaw,
        minY,
        maxY,
      },
      {
        kind: 'obb',
        id: 'sovo-front-atrium',
        x: atriumCenter.x,
        z: atriumCenter.z,
        halfW: 17.6,
        halfD: 5.4,
        yaw: placement.yaw,
        minY,
        maxY: placement.baseY + 12.6,
      },
    ]
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, 36, 76)
    const backCam = localToWorldXZ(placement, -56, -54)
    return [
      {
        id: 'sovo-hero-front',
        label: '双创中心正立面',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(heroCam, placement.center),
        pitch: -0.32,
        radius: 82,
      },
      {
        id: 'sovo-aerial-overview',
        label: '屋顶露台鸟瞰',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(backCam, placement.center),
        pitch: -0.44,
        radius: 86,
      },
      {
        id: 'sovo-walk-arrival',
        label: '入口广场仰望',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.12,
        radius: 0,
      },
    ]
  },
}
