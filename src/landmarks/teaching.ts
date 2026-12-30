import * as THREE from 'three'
import {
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

const TEACHING_COLORS = {
  plinthDark: 0x5a6168,
  plinthStone: 0xc9c5bc,
  wallLight: 0xebe8e1,
  wallWarm: 0xdedad0,
  louver: 0xf2f0ea,
  glass: 0x3b6c8a,
  glassDeep: 0x2a4e68,
  mullion: 0x8d9aa6,
  slate: 0x353f48,
  itCasing: 0xf2f4f7,
  itBlue: 0x175a94,
  waveDeep: 0x155d94,
  waveTeal: 0x3498c4,
  lobbyGlow: 0xd4b584,
  clockFace: 0xf7f4ec,
  clockHand: 0x1c2228,
  brass: 0xa28146,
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

interface WaveRibbonOptions {
  width: number
  height: number
  depth: number
  amplitude: number
  cycles: number
  phase: number
}

interface HorizontalLouversOptions {
  ctx: Parameters<Landmark['build']>[0]['ctx']
  cx: number
  cz: number
  baseY: number
  width: number
  depth: number
  floorHeight: number
  floors: number
  faces: readonly ('front' | 'back' | 'left' | 'right')[]
}

interface ClockFaceOptions {
  ctx: Parameters<Landmark['build']>[0]['ctx']
  cx: number
  cy: number
  cz: number
  radius: number
  yaw: number
  disposables: THREE.BufferGeometry[]
}

function createWaveRibbonGeometry(opts: WaveRibbonOptions): THREE.BufferGeometry {
  const { width, height, depth, amplitude, cycles, phase } = opts
  const segs = 36
  const hw = width * 0.5
  const shape = new THREE.Shape()
  shape.moveTo(-hw, 0)
  for (let i = 0; i <= segs; i++) {
    const t = i / segs
    const x = -hw + width * t
    const y = Math.sin(t * Math.PI * 2 * cycles + phase) * amplitude
    shape.lineTo(x, y)
  }
  for (let i = segs; i >= 0; i--) {
    const t = i / segs
    const x = -hw + width * t
    const y = height + Math.sin(t * Math.PI * 2 * cycles + phase) * amplitude
    shape.lineTo(x, y)
  }
  shape.closePath()

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 1,
  })
  geom.translate(0, 0, -depth * 0.5)
  geom.computeVertexNormals()
  return geom
}

function addHorizontalLouvers(opts: HorizontalLouversOptions): void {
  const { ctx, cx, cz, baseY, width, depth, floorHeight, floors, faces } = opts
  const bladeH = 0.16
  const bladeOut = 0.58
  for (let f = 1; f <= floors; f++) {
    const y = baseY + f * floorHeight - 0.55
    for (const face of faces) {
      if (face === 'front') {
        ctx.box({ x: cx, y, z: cz + depth * 0.5 + bladeOut * 0.5, w: width + 0.3, h: bladeH, d: bladeOut, material: TEACHING_COLORS.louver })
      } else if (face === 'back') {
        ctx.box({ x: cx, y, z: cz - depth * 0.5 - bladeOut * 0.5, w: width + 0.3, h: bladeH, d: bladeOut, material: TEACHING_COLORS.louver })
      } else if (face === 'right') {
        ctx.box({ x: cx + width * 0.5 + bladeOut * 0.5, y, z: cz, w: bladeOut, h: bladeH, d: depth + 0.3, material: TEACHING_COLORS.louver })
      } else if (face === 'left') {
        ctx.box({ x: cx - width * 0.5 - bladeOut * 0.5, y, z: cz, w: bladeOut, h: bladeH, d: depth + 0.3, material: TEACHING_COLORS.louver })
      }
    }
  }
}

function addClockFace(opts: ClockFaceOptions): void {
  const { ctx, cx, cy, cz, radius, yaw, disposables } = opts
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  const place = (local: { lx: number; ly: number; lz: number }) => ({
    x: cx + local.lx * cosY + local.lz * sinY,
    y: cy + local.ly,
    z: cz - local.lx * sinY + local.lz * cosY,
  })

  // 外圈青铜/深灰表圈与米白表盘
  const bezelGeom = new THREE.CylinderGeometry(radius + 0.24, radius + 0.24, 0.22, 24)
  bezelGeom.rotateX(Math.PI * 0.5)
  const bezelPos = place({ lx: 0, ly: 0, lz: 0.08 })
  ctx.mesh(bezelGeom, TEACHING_COLORS.slate, { ...bezelPos, yaw })
  disposables.push(bezelGeom)

  const dialGeom = new THREE.CylinderGeometry(radius, radius, 0.2, 24)
  dialGeom.rotateX(Math.PI * 0.5)
  const dialPos = place({ lx: 0, ly: 0, lz: 0.14 })
  ctx.mesh(dialGeom, TEACHING_COLORS.clockFace, { ...dialPos, yaw })
  disposables.push(dialGeom)

  // 12 个立体刻度（12/3/6/9 加粗）
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2
    const major = i % 3 === 0
    const tickLen = major ? 0.28 : 0.16
    const tickW = major ? 0.09 : 0.05
    const r = radius - tickLen * 0.5 - 0.12
    const lx = Math.sin(angle) * r
    const ly = Math.cos(angle) * r
    const geom = new THREE.BoxGeometry(tickW, tickLen, 0.08)
    geom.rotateZ(-angle)
    const p = place({ lx, ly, lz: 0.25 })
    ctx.mesh(geom, TEACHING_COLORS.clockHand, { ...p, yaw })
    disposables.push(geom)
  }

  // 时针指向 9 点钟（直面表盘时局部 -X 为左侧 9 点位置）
  const hourLen = radius * 0.56
  const hourPos = place({ lx: -hourLen * 0.42, ly: 0, lz: 0.28 })
  ctx.box({
    x: hourPos.x,
    y: hourPos.y,
    z: hourPos.z,
    w: hourLen,
    h: 0.14,
    d: 0.08,
    yaw,
    material: TEACHING_COLORS.clockHand,
  })

  // 分针指向 12 点钟（局部 +Y）
  const minLen = radius * 0.78
  const minPos = place({ lx: 0, ly: minLen * 0.42, lz: 0.3 })
  ctx.box({
    x: minPos.x,
    y: minPos.y,
    z: minPos.z,
    w: 0.1,
    h: minLen,
    d: 0.08,
    yaw,
    material: TEACHING_COLORS.clockHand,
  })

  // 中心铜轴帽
  const hubGeom = new THREE.CylinderGeometry(0.14, 0.14, 0.12, 12)
  hubGeom.rotateX(Math.PI * 0.5)
  const hubPos = place({ lx: 0, ly: 0, lz: 0.32 })
  ctx.mesh(hubGeom, TEACHING_COLORS.brass, { ...hubPos, yaw })
  disposables.push(hubGeom)
}

export const teachingLandmark: Landmark = {
  id: 'teaching',
  card: {
    title: 'A1 教学楼',
    subtitle: '核心教学主楼 · “IT”立面与 9 点钟楼',
    tier: 'hero',
    intro:
      '面向银杏中央广场的五层核心教学楼，明快灰白外墙与水平遮阳百叶围合出层次分明的入口庭院。正立面镶嵌醒目的立体“IT”字母空中廊桥与海蓝波纹腰线，屋顶四面钟楼指针恒指 9 点，致意东软建校精神与 ICT 办学特色。',
    highlights: [
      '立体“IT”字母造型空中廊桥立面装饰',
      '双层海蓝波纹腰线（海纳百川意象）',
      '屋顶标志性四面钟楼与 9 点钟表盘',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 2.6
    const plinthTopY = baseY + 0.9
    const floors = 5
    const mainH = 18.0
    const floorH = mainH / floors
    const roofY = plinthTopY + mainH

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

    // 实心基座（下探至 1.86 m，覆盖西侧广场低坡）
    addBoxBetween({ lx: 0, lz: -0.1, bottomY: foundationY, topY: baseY + 0.24, w: 55.6, d: 43.2, material: TEACHING_COLORS.plinthDark })
    addBoxBetween({ lx: 0, lz: -0.1, bottomY: baseY + 0.24, topY: plinthTopY, w: 55.0, d: 42.6, material: TEACHING_COLORS.plinthStone })

    // U 形五层主体：后侧主教学体块 + 左右前伸翼楼
    const rearZ = -5.8
    const rearD = 31.0
    addCurtainWallBlock(ctx, {
      x: 0,
      z: rearZ,
      baseY: plinthTopY,
      width: 54.6,
      depth: rearD,
      height: mainH,
      floors,
      bayWidth: 3.9,
      glassColor: TEACHING_COLORS.glass,
      spandrelColor: TEACHING_COLORS.wallLight,
      mullionColor: TEACHING_COLORS.mullion,
      parapetHeight: 0.72,
    })
    addHorizontalLouvers({
      ctx,
      cx: 0,
      cz: rearZ,
      baseY: plinthTopY,
      width: 54.6,
      depth: rearD,
      floorHeight: floorH,
      floors,
      faces: ['back', 'left', 'right'],
    })

    const wingW = 16.4
    const wingD = 11.4
    const wingZ = 15.4
    for (const sx of [-1, 1] as const) {
      const wx = sx * 19.1
      addCurtainWallBlock(ctx, {
        x: wx,
        z: wingZ,
        baseY: plinthTopY,
        width: wingW,
        depth: wingD,
        height: mainH,
        floors,
        bayWidth: 3.6,
        glassColor: TEACHING_COLORS.glass,
        spandrelColor: TEACHING_COLORS.wallLight,
        mullionColor: TEACHING_COLORS.mullion,
        parapetHeight: 0.72,
      })
      addHorizontalLouvers({
        ctx,
        cx: wx,
        cz: wingZ,
        baseY: plinthTopY,
        width: wingW,
        depth: wingD,
        floorHeight: floorH,
        floors,
        faces: ['front', sx < 0 ? 'left' : 'right'],
      })
      // 翼楼内侧坚固石材包框柱
      addBoxBetween({ lx: sx * 11.15, lz: wingZ + wingD * 0.5 - 0.5, bottomY: plinthTopY, topY: roofY + 0.72, w: 1.35, d: 1.4, material: TEACHING_COLORS.wallWarm })
      addBoxBetween({ lx: sx * 27.15, lz: wingZ + wingD * 0.5 - 0.5, bottomY: plinthTopY, topY: roofY + 0.72, w: 1.35, d: 1.4, material: TEACHING_COLORS.wallWarm })
    }

    // 入口内凹幕墙与双层大厅背景（顶面内收于屋顶板之下防共面闪烁）
    addBoxBetween({ lx: 0, lz: 10.4, bottomY: plinthTopY, topY: roofY - 0.2, w: 22.0, d: 1.6, material: TEACHING_COLORS.glassDeep })
    for (let f = 1; f < floors; f++) {
      addBoxBetween({
        lx: 0,
        lz: 10.8,
        bottomY: plinthTopY + f * floorH - 0.35,
        topY: plinthTopY + f * floorH + 0.35,
        w: 22.2,
        d: 1.2,
        material: TEACHING_COLORS.wallLight,
      })
    }
    addBoxBetween({ lx: 0, lz: 15.0, bottomY: plinthTopY, topY: plinthTopY + 3.85, w: 21.8, d: 10.6, material: TEACHING_COLORS.wallWarm })
    addBoxBetween({ lx: 0, lz: 19.9, bottomY: plinthTopY, topY: plinthTopY + 3.65, w: 12.2, d: 0.95, material: TEACHING_COLORS.glassDeep })
    addBoxBetween({ lx: 0, lz: 20.42, bottomY: plinthTopY + 0.35, topY: plinthTopY + 2.85, w: 9.8, d: 0.14, material: TEACHING_COLORS.lobbyGlow })

    // 招牌双层海蓝波纹腰线（波谷严格高于雨棚顶面 plinthTopY + 4.10，波峰低于 “IT” 底边 plinthTopY + 5.65）
    const waveDeepGeom = createWaveRibbonGeometry({
      width: 22.4,
      height: 0.54,
      depth: 0.56,
      amplitude: 0.2,
      cycles: 2.5,
      phase: 0,
    })
    ctx.mesh(waveDeepGeom, TEACHING_COLORS.waveDeep, { x: 0, y: plinthTopY + 4.38, z: 20.1 })
    disposables.push(waveDeepGeom)

    const waveTealGeom = createWaveRibbonGeometry({
      width: 22.4,
      height: 0.46,
      depth: 0.44,
      amplitude: 0.16,
      cycles: 2.5,
      phase: Math.PI * 0.65,
    })
    ctx.mesh(waveTealGeom, TEACHING_COLORS.waveTeal, { x: 0, y: plinthTopY + 4.86, z: 20.42 })
    disposables.push(waveTealGeom)

    // 招牌 “IT” 立体字母空中廊桥（面对正立面 +Z 时 -X 为左，+X 为右）
    const itZ = 18.6
    const itTieZ = 14.5
    // 回连主楼的承托系梁（确保无视觉悬空）
    addBoxBetween({ lx: -4.6, lz: itTieZ, bottomY: plinthTopY + 5.7, topY: plinthTopY + 6.95, w: 2.0, d: 8.2, material: TEACHING_COLORS.slate })
    addBoxBetween({ lx: -4.6, lz: itTieZ, bottomY: plinthTopY + 14.65, topY: plinthTopY + 15.9, w: 2.0, d: 8.2, material: TEACHING_COLORS.slate })
    addBoxBetween({ lx: 3.9, lz: itTieZ, bottomY: plinthTopY + 14.45, topY: plinthTopY + 16.05, w: 2.2, d: 8.4, material: TEACHING_COLORS.slate })
    addBoxBetween({ lx: 3.9, lz: 18.4, bottomY: plinthTopY + 3.8, topY: plinthTopY + 5.65, w: 2.1, d: 2.2, material: TEACHING_COLORS.wallWarm })
    addBoxBetween({ lx: -4.6, lz: 18.4, bottomY: plinthTopY + 3.8, topY: plinthTopY + 5.65, w: 2.1, d: 2.2, material: TEACHING_COLORS.wallWarm })

    // 字母 “I”
    addBoxBetween({ lx: -4.6, lz: itZ, bottomY: plinthTopY + 5.65, topY: plinthTopY + 7.15, w: 4.4, d: 2.2, material: TEACHING_COLORS.itCasing })
    addBoxBetween({ lx: -4.6, lz: itZ, bottomY: plinthTopY + 7.15, topY: plinthTopY + 14.65, w: 2.0, d: 2.0, material: TEACHING_COLORS.itCasing })
    addBoxBetween({ lx: -4.6, lz: itZ, bottomY: plinthTopY + 14.65, topY: plinthTopY + 16.15, w: 4.4, d: 2.2, material: TEACHING_COLORS.itCasing })
    addBoxBetween({ lx: -4.6, lz: itZ + 1.12, bottomY: plinthTopY + 5.85, topY: plinthTopY + 6.95, w: 4.0, d: 0.24, material: TEACHING_COLORS.itBlue })
    addBoxBetween({ lx: -4.6, lz: itZ + 1.02, bottomY: plinthTopY + 7.15, topY: plinthTopY + 14.65, w: 1.56, d: 0.24, material: TEACHING_COLORS.itBlue })
    addBoxBetween({ lx: -4.6, lz: itZ + 1.12, bottomY: plinthTopY + 14.85, topY: plinthTopY + 15.95, w: 4.0, d: 0.24, material: TEACHING_COLORS.itBlue })

    // 字母 “T”
    addBoxBetween({ lx: 3.9, lz: itZ, bottomY: plinthTopY + 5.65, topY: plinthTopY + 14.35, w: 2.15, d: 2.1, material: TEACHING_COLORS.itCasing })
    addBoxBetween({ lx: 3.9, lz: itZ, bottomY: plinthTopY + 14.35, topY: plinthTopY + 16.15, w: 9.4, d: 2.6, material: TEACHING_COLORS.itCasing })
    addBoxBetween({ lx: 3.9, lz: itZ + 1.07, bottomY: plinthTopY + 5.85, topY: plinthTopY + 14.35, w: 1.72, d: 0.24, material: TEACHING_COLORS.itBlue })
    addBoxBetween({ lx: 3.9, lz: itZ + 1.32, bottomY: plinthTopY + 14.55, topY: plinthTopY + 15.95, w: 8.95, d: 0.24, material: TEACHING_COLORS.itBlue })

    // 入口雨棚与 “A1 教学楼” 牌匾（无校徽）；柱脚位于 z = 22.77（底座 z ∈ [22.54, 23.00]）
    addEntranceCanopy(ctx, {
      x: 0,
      z: 21.45,
      y: plinthTopY + 3.88,
      width: 13.8,
      depth: 3.4,
      thickness: 0.44,
      roofColor: 0x3b6582,
      trimColor: TEACHING_COLORS.slate,
      columnColor: TEACHING_COLORS.slate,
      withColumns: true,
      columnHeight: 3.64,
    })

    addSignBoard(ctx, {
      x: 0,
      y: plinthTopY + 4.86,
      z: 23.16,
      width: 7.8,
      height: 1.32,
      depth: 0.28,
      text: 'A1 教学楼',
      subtext: 'TEACHING BUILDING A1',
      bgColor: '#174870',
      fgColor: '#f5f7fa',
      accentColor: '#7dc0e0',
      frameColor: TEACHING_COLORS.slate,
      disposables,
    })

    // 实心入口平台前延至 z = 23.2（完整承托雨棚双柱底座并留出 0.2 m 边沿），再无缝衔接迎宾大台阶
    const platformBackZ = 19.5
    const platformFrontZ = 23.2
    const stepRun = 4.0
    const stepOuterZ = platformFrontZ + stepRun
    const stepWorld = localToWorldXZ(placement, 0, stepOuterZ)
    const stepGroundY = Math.min(baseY - 0.1, terrain.heightAt(stepWorld.x, stepWorld.z))
    const stepBaseY = stepGroundY - 0.08
    addBoxBetween({
      lx: 0,
      lz: (platformBackZ + platformFrontZ) * 0.5,
      bottomY: foundationY,
      topY: plinthTopY,
      w: 16.4,
      d: platformFrontZ - platformBackZ,
      material: TEACHING_COLORS.plinthStone,
    })
    addStoneSteps(ctx, {
      x: 0,
      z: platformFrontZ + stepRun * 0.5,
      baseY: stepBaseY,
      width: 14.4,
      rise: plinthTopY - stepBaseY,
      run: stepRun,
      steps: 16,
      foundationDepth: Math.max(0.8, stepBaseY - foundationY),
      color: TEACHING_COLORS.plinthStone,
      cheekWallColor: TEACHING_COLORS.plinthDark,
    })

    // 两侧现代庭院灯（退开至大台阶坡脚外侧）
    for (const sx of [-1, 1] as const) {
      const lx = sx * 8.9
      const lz = 26.9
      const lw = localToWorldXZ(placement, lx, lz)
      addLampPost(ctx, {
        x: lx,
        z: lz,
        baseY: terrain.heightAt(lw.x, lw.z),
        height: 3.9,
        style: 'modern',
      })
    }

    // 屋顶标志性四面钟楼（指针恒指 9:00）
    const towerZ = 5.4
    addBoxBetween({ lx: 0, lz: towerZ, bottomY: roofY - 0.1, topY: roofY + 1.4, w: 6.8, d: 6.8, material: TEACHING_COLORS.wallWarm })
    addBoxBetween({ lx: 0, lz: towerZ, bottomY: roofY + 1.4, topY: roofY + 1.75, w: 7.2, d: 7.2, material: TEACHING_COLORS.slate })
    addBoxBetween({ lx: 0, lz: towerZ, bottomY: roofY + 1.75, topY: roofY + 5.75, w: 5.4, d: 5.4, material: TEACHING_COLORS.wallLight })
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        addBoxBetween({ lx: sx * 2.55, lz: towerZ + sz * 2.55, bottomY: roofY + 1.75, topY: roofY + 9.95, w: 0.62, d: 0.62, material: TEACHING_COLORS.slate })
      }
      addBoxBetween({ lx: sx * 2.74, lz: towerZ, bottomY: roofY + 2.4, topY: roofY + 5.1, w: 0.14, d: 1.35, material: TEACHING_COLORS.glassDeep })
    }
    for (const sz of [-1, 1] as const) {
      addBoxBetween({ lx: 0, lz: towerZ + sz * 2.74, bottomY: roofY + 2.4, topY: roofY + 5.1, w: 1.35, d: 0.14, material: TEACHING_COLORS.glassDeep })
    }

    // 时钟舱与挑檐帽
    addBoxBetween({ lx: 0, lz: towerZ, bottomY: roofY + 5.75, topY: roofY + 9.95, w: 5.6, d: 5.6, material: TEACHING_COLORS.louver })
    addBoxBetween({ lx: 0, lz: towerZ, bottomY: roofY + 9.95, topY: roofY + 10.52, w: 6.75, d: 6.75, material: TEACHING_COLORS.slate })

    const clockY = roofY + 7.82
    const clockOffset = 2.82
    const clockRadius = 1.56
    addClockFace({ ctx, cx: 0, cy: clockY, cz: towerZ + clockOffset, radius: clockRadius, yaw: 0, disposables })
    addClockFace({ ctx, cx: 0, cy: clockY, cz: towerZ - clockOffset, radius: clockRadius, yaw: Math.PI, disposables })
    addClockFace({ ctx, cx: clockOffset, cy: clockY, cz: towerZ, radius: clockRadius, yaw: Math.PI * 0.5, disposables })
    addClockFace({ ctx, cx: -clockOffset, cy: clockY, cz: towerZ, radius: clockRadius, yaw: -Math.PI * 0.5, disposables })

    // 钟楼攒尖顶与避雷针/铜尖顶
    const capGeom = new THREE.ConeGeometry(4.2, 2.35, 4)
    capGeom.rotateY(Math.PI * 0.25)
    ctx.mesh(capGeom, TEACHING_COLORS.slate, { x: 0, y: roofY + 11.7, z: towerZ })
    disposables.push(capGeom)
    addBoxBetween({ lx: 0, lz: towerZ, bottomY: roofY + 12.7, topY: roofY + 13.08, w: 0.62, d: 0.62, material: TEACHING_COLORS.brass })
    addBoxBetween({ lx: 0, lz: towerZ, bottomY: roofY + 13.08, topY: roofY + 14.35, w: 0.16, d: 0.16, material: TEACHING_COLORS.brass })
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    const center = localToWorldXZ(placement, 0, -0.1)
    return [
      {
        kind: 'obb',
        id: 'teaching-main',
        x: center.x,
        z: center.z,
        halfW: 28.0,
        halfD: 21.8,
        yaw: placement.yaw,
        minY: placement.minGroundY - 1.5,
        maxY: placement.baseY + 24.0,
      },
    ]
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, -24, 66)
    const clockCam = localToWorldXZ(placement, 22, 54)
    return [
      {
        id: 'teaching-hero-front',
        label: 'A1 主立面全景',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(heroCam, placement.center),
        pitch: -0.32,
        radius: 72,
      },
      {
        id: 'teaching-clock-tower',
        label: 'IT 立面与 9 点钟楼',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(clockCam, placement.center),
        pitch: -0.2,
        radius: 58,
      },
      {
        id: 'teaching-walk-arrival',
        label: '广场仰望钟楼',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.2,
        radius: 0,
      },
    ]
  },
}
