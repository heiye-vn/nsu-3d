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

function createWaveRibbonGeometry(
  width: number,
  height: number,
  depth: number,
  amplitude: number,
  cycles: number,
  phase: number,
): THREE.BufferGeometry {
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

function addHorizontalLouvers(
  ctx: Parameters<Landmark['build']>[0]['ctx'],
  cx: number,
  cz: number,
  baseY: number,
  width: number,
  depth: number,
  floorHeight: number,
  floors: number,
  faces: readonly ('front' | 'back' | 'left' | 'right')[],
): void {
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

function addClockFace(
  ctx: Parameters<Landmark['build']>[0]['ctx'],
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  yaw: number,
  disposables: THREE.BufferGeometry[],
): void {
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  const place = (lx: number, ly: number, lz: number) => ({
    x: cx + lx * cosY + lz * sinY,
    y: cy + ly,
    z: cz - lx * sinY + lz * cosY,
  })

  // 外圈青铜/深灰表圈与米白表盘
  const bezelGeom = new THREE.CylinderGeometry(radius + 0.24, radius + 0.24, 0.22, 24)
  bezelGeom.rotateX(Math.PI * 0.5)
  const bezelPos = place(0, 0, 0.08)
  ctx.mesh(bezelGeom, TEACHING_COLORS.slate, { ...bezelPos, yaw })
  disposables.push(bezelGeom)

  const dialGeom = new THREE.CylinderGeometry(radius, radius, 0.2, 24)
  dialGeom.rotateX(Math.PI * 0.5)
  const dialPos = place(0, 0, 0.14)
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
    const p = place(lx, ly, 0.25)
    ctx.mesh(geom, TEACHING_COLORS.clockHand, { ...p, yaw })
    disposables.push(geom)
  }

  // 时针指向 9 点钟（直面表盘时局部 -X 为左侧 9 点位置）
  const hourLen = radius * 0.56
  const hourPos = place(-hourLen * 0.42, 0, 0.28)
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
  const minPos = place(0, minLen * 0.42, 0.3)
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
  const hubPos = place(0, 0, 0.32)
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

    const addBoxBetween = (
      lx: number,
      lz: number,
      bottomY: number,
      topY: number,
      w: number,
      d: number,
      material: number,
    ): void => {
      const h = Math.max(0.05, topY - bottomY)
      ctx.box({ x: lx, y: bottomY + h * 0.5, z: lz, w, h, d, material })
    }

    // 实心基座（下探至 1.86 m，覆盖西侧广场低坡）
    addBoxBetween(0, -0.1, foundationY, baseY + 0.24, 55.6, 43.2, TEACHING_COLORS.plinthDark)
    addBoxBetween(0, -0.1, baseY + 0.24, plinthTopY, 55.0, 42.6, TEACHING_COLORS.plinthStone)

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
    addHorizontalLouvers(ctx, 0, rearZ, plinthTopY, 54.6, rearD, floorH, floors, [
      'back',
      'left',
      'right',
    ])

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
      addHorizontalLouvers(ctx, wx, wingZ, plinthTopY, wingW, wingD, floorH, floors, [
        'front',
        sx < 0 ? 'left' : 'right',
      ])
      // 翼楼内侧坚固石材包框柱
      addBoxBetween(sx * 11.15, wingZ + wingD * 0.5 - 0.5, plinthTopY, roofY + 0.72, 1.35, 1.4, TEACHING_COLORS.wallWarm)
      addBoxBetween(sx * 27.15, wingZ + wingD * 0.5 - 0.5, plinthTopY, roofY + 0.72, 1.35, 1.4, TEACHING_COLORS.wallWarm)
    }

    // 入口内凹幕墙与双层大厅背景
    addBoxBetween(0, 10.4, plinthTopY, roofY, 22.0, 1.6, TEACHING_COLORS.glassDeep)
    for (let f = 1; f < floors; f++) {
      addBoxBetween(0, 10.8, plinthTopY + f * floorH - 0.35, plinthTopY + f * floorH + 0.35, 22.2, 1.2, TEACHING_COLORS.wallLight)
    }
    addBoxBetween(0, 15.0, plinthTopY, plinthTopY + 3.85, 21.8, 10.6, TEACHING_COLORS.wallWarm)
    addBoxBetween(0, 19.9, plinthTopY, plinthTopY + 3.65, 12.2, 0.95, TEACHING_COLORS.glassDeep)
    addBoxBetween(0, 20.42, plinthTopY + 0.35, plinthTopY + 2.85, 9.8, 0.14, TEACHING_COLORS.lobbyGlow)

    // 招牌双层海蓝波纹腰线（海纳百川意象，置于雨棚之上、 “IT” 空中廊桥下方且互不穿插）
    const waveDeepGeom = createWaveRibbonGeometry(22.4, 0.62, 0.56, 0.24, 2.5, 0)
    ctx.mesh(waveDeepGeom, TEACHING_COLORS.waveDeep, { x: 0, y: plinthTopY + 4.25, z: 20.1 })
    disposables.push(waveDeepGeom)

    const waveTealGeom = createWaveRibbonGeometry(22.4, 0.5, 0.44, 0.2, 2.5, Math.PI * 0.65)
    ctx.mesh(waveTealGeom, TEACHING_COLORS.waveTeal, { x: 0, y: plinthTopY + 4.78, z: 20.42 })
    disposables.push(waveTealGeom)

    // 招牌 “IT” 立体字母空中廊桥（面对正立面 +Z 时 -X 为左，+X 为右）
    const itZ = 18.6
    const itTieZ = 14.5
    // 回连主楼的承托系梁（确保无视觉悬空）
    addBoxBetween(-4.6, itTieZ, plinthTopY + 5.7, plinthTopY + 6.95, 2.0, 8.2, TEACHING_COLORS.slate)
    addBoxBetween(-4.6, itTieZ, plinthTopY + 14.65, plinthTopY + 15.9, 2.0, 8.2, TEACHING_COLORS.slate)
    addBoxBetween(3.9, itTieZ, plinthTopY + 14.45, plinthTopY + 16.05, 2.2, 8.4, TEACHING_COLORS.slate)
    addBoxBetween(3.9, 18.4, plinthTopY + 3.8, plinthTopY + 5.65, 2.1, 2.2, TEACHING_COLORS.wallWarm)
    addBoxBetween(-4.6, 18.4, plinthTopY + 3.8, plinthTopY + 5.65, 2.1, 2.2, TEACHING_COLORS.wallWarm)

    // 字母 “I”
    addBoxBetween(-4.6, itZ, plinthTopY + 5.65, plinthTopY + 7.15, 4.4, 2.2, TEACHING_COLORS.itCasing)
    addBoxBetween(-4.6, itZ, plinthTopY + 7.15, plinthTopY + 14.65, 2.0, 2.0, TEACHING_COLORS.itCasing)
    addBoxBetween(-4.6, itZ, plinthTopY + 14.65, plinthTopY + 16.15, 4.4, 2.2, TEACHING_COLORS.itCasing)
    addBoxBetween(-4.6, itZ + 1.12, plinthTopY + 5.85, plinthTopY + 6.95, 4.0, 0.24, TEACHING_COLORS.itBlue)
    addBoxBetween(-4.6, itZ + 1.02, plinthTopY + 7.15, plinthTopY + 14.65, 1.56, 0.24, TEACHING_COLORS.itBlue)
    addBoxBetween(-4.6, itZ + 1.12, plinthTopY + 14.85, plinthTopY + 15.95, 4.0, 0.24, TEACHING_COLORS.itBlue)

    // 字母 “T”
    addBoxBetween(3.9, itZ, plinthTopY + 5.65, plinthTopY + 14.35, 2.15, 2.1, TEACHING_COLORS.itCasing)
    addBoxBetween(3.9, itZ, plinthTopY + 14.35, plinthTopY + 16.15, 9.4, 2.6, TEACHING_COLORS.itCasing)
    addBoxBetween(3.9, itZ + 1.07, plinthTopY + 5.85, plinthTopY + 14.35, 1.72, 0.24, TEACHING_COLORS.itBlue)
    addBoxBetween(3.9, itZ + 1.32, plinthTopY + 14.55, plinthTopY + 15.95, 8.95, 0.24, TEACHING_COLORS.itBlue)

    // 入口雨棚与 “A1 教学楼” 牌匾（无校徽）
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
      columnHeight: 3.65,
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

    // 迎宾大台阶（由广场西侧低坡衔接至 plinthTopY，严控于 landingPoint=30 m 内侧）
    const stepOuterZ = 26.5
    const stepWorld = localToWorldXZ(placement, 0, stepOuterZ)
    const stepGroundY = Math.min(baseY - 0.1, terrain.heightAt(stepWorld.x, stepWorld.z))
    const stepBaseY = stepGroundY - 0.08
    addBoxBetween(0, 20.9, foundationY, plinthTopY, 16.4, 2.8, TEACHING_COLORS.plinthStone)
    addStoneSteps(ctx, {
      x: 0,
      z: 24.3,
      baseY: stepBaseY,
      width: 14.4,
      rise: plinthTopY - stepBaseY,
      run: 4.4,
      steps: 15,
      foundationDepth: Math.max(0.8, stepBaseY - foundationY),
      color: TEACHING_COLORS.plinthStone,
      cheekWallColor: TEACHING_COLORS.plinthDark,
    })

    // 两侧现代庭院灯
    for (const sx of [-1, 1] as const) {
      const lx = sx * 8.9
      const lz = 26.1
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
    addBoxBetween(0, towerZ, roofY - 0.1, roofY + 1.4, 6.8, 6.8, TEACHING_COLORS.wallWarm)
    addBoxBetween(0, towerZ, roofY + 1.4, roofY + 1.75, 7.2, 7.2, TEACHING_COLORS.slate)
    addBoxBetween(0, towerZ, roofY + 1.75, roofY + 5.75, 5.4, 5.4, TEACHING_COLORS.wallLight)
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        addBoxBetween(sx * 2.55, towerZ + sz * 2.55, roofY + 1.75, roofY + 9.95, 0.62, 0.62, TEACHING_COLORS.slate)
      }
      addBoxBetween(sx * 2.74, towerZ, roofY + 2.4, roofY + 5.1, 0.14, 1.35, TEACHING_COLORS.glassDeep)
    }
    for (const sz of [-1, 1] as const) {
      addBoxBetween(0, towerZ + sz * 2.74, roofY + 2.4, roofY + 5.1, 1.35, 0.14, TEACHING_COLORS.glassDeep)
    }

    // 时钟舱与挑檐帽
    addBoxBetween(0, towerZ, roofY + 5.75, roofY + 9.95, 5.6, 5.6, TEACHING_COLORS.louver)
    addBoxBetween(0, towerZ, roofY + 9.95, roofY + 10.52, 6.75, 6.75, TEACHING_COLORS.slate)

    const clockY = roofY + 7.82
    const clockOffset = 2.82
    const clockRadius = 1.56
    addClockFace(ctx, 0, clockY, towerZ + clockOffset, clockRadius, 0, disposables)
    addClockFace(ctx, 0, clockY, towerZ - clockOffset, clockRadius, Math.PI, disposables)
    addClockFace(ctx, clockOffset, clockY, towerZ, clockRadius, Math.PI * 0.5, disposables)
    addClockFace(ctx, -clockOffset, clockY, towerZ, clockRadius, -Math.PI * 0.5, disposables)

    // 钟楼攒尖顶与避雷针/铜尖顶
    const capGeom = new THREE.ConeGeometry(4.2, 2.35, 4)
    capGeom.rotateY(Math.PI * 0.25)
    ctx.mesh(capGeom, TEACHING_COLORS.slate, { x: 0, y: roofY + 11.7, z: towerZ })
    disposables.push(capGeom)
    addBoxBetween(0, towerZ, roofY + 12.7, roofY + 13.08, 0.62, 0.62, TEACHING_COLORS.brass)
    addBoxBetween(0, towerZ, roofY + 13.08, roofY + 14.35, 0.16, 0.16, TEACHING_COLORS.brass)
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
