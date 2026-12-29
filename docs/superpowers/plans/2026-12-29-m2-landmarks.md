# 《漫游青城》M2 地标精建实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成《漫游青城》M2 阶段：构建川西与现代参数化构件库、整平湖盆与生成 InstancedMesh 校园林荫树阵、精建 9 个核心地标与 2 个中等精度地标（融合成都东软学院真实建筑特色），并接入 3D 地标图钉、导览简介卡片与多机位 `viewpoint` 飞行切换。

**Architecture:** 在 M1 数据与核心引擎之上新增三层能力：（1）`src/builders/chuanxi.ts` 与 `src/builders/architectural.ts` 沉淀可复用的川西园林与现代 IT 建筑参数化构件；（2）`src/landmarks/` 以统一 `Landmark` 接口实现全部 11 个地标模块，所有锚点/朝向/尺度均从 `data/campus.geojson` 实时计算，无硬编码绝对世界坐标，被接管的普通白模自动跳过；（3）`src/ui/pins.ts` 与 `src/ui/landmark-card.ts` 将 3D 图钉、多机位导览卡片与 `Navigator` 无缝联动。

**Tech Stack:** TypeScript 5 + Vite 7 + Three.js（WebGL2）+ Vitest 3（复用 M1 全部基座与门禁）

**Spec:** [2026-12-29-qingcheng-campus-design.md](file:///Users/shunpingzi/Desktop/project/docs/superpowers/specs/2026-12-29-qingcheng-campus-design.md)

## Global Constraints

- 分支策略：基于 M1 终审通过的 `feat/m1-skeleton`（`c8b8f50`）切出 `feat/m2-landmarks`，Commit 信息使用中文，推送前需老大确认。
- 零代码拷贝：不复制 `swjtu-3d` 任何代码或素材。
- 单一坐标系：米制（`+X` 朝东，`-Z` 朝北，`+Y` 朝上），`yaw` 与 `campus-schema.ts` / `navigation.ts` 保持一致；地标锚点取自 `campus.geojson`，禁止硬编码世界坐标。
- 版权与合规：不使用校徽；门匾仅绘制学校/建筑规范中文或英文标识文字；禁止在生产包泄露 `refs/`；保留 `个人作品 · 非官方` 标识。
- 体积与性能预算：离线单文件 HTML `<= 10 MB`、在线首屏 JS/CSS `<= 3 MB`；精建后全校总 draw calls 保持克制（目标 `<= 80`，树木/重复构件优先 `InstancedMesh` 与 `BuildContext` 合批）；低画质下自动降低树木密度与水体开销。
- 命名与风格：所有对外 API 与构件函数使用具名对象参数；禁止使用 TypeScript `enum` 与构造参数属性（保持 Node 原生 type-stripping 兼容）；禁止使用 `innerHTML` 拼接文案。

## Review Focus

以下 5 类 M2 最易出问题的风险已绑定到对应任务测试：
1. **精建地标封堵校门主路或地标 `landingPoint`**：新增门柱、台阶、雕塑、树阵或栏杆若错误注册碰撞体，会破坏 M1 已通过的 10/10 步行可达性。（Task 2、Task 3、Task 7）
2. **坡地地标悬空或埋地**：地标局部构件若未以底座最低角/平台压平高程为基准并向下延展基础裙边，在青城山坡地上会出现底座悬空漏光。（Task 1、Task 3、Task 4、Task 5）
3. **3D 图钉遮挡交互、透穿模态框或相机背后倒投**：世界坐标在相机背面（NDC `z > 1`）时若未剔除，图钉会反投到屏幕上；打开小地图或地标抽屉时图钉应退让不可点。（Task 6）
4. **地标多机位 `viewpoint` 穿楼或陷入地下**：每个地标的导览机位必须保证相机高度高于地形且坐标全部有限，支持平滑飞行与随时打断。（Task 6）
5. **draw calls 与包体失控**：11 个精建地标叠加程序贴图与林荫树阵，若未复用材质/合批/实例化，会导致移动端掉帧或超 3 MB / 10 MB 预算。（Task 1、Task 2、Task 7）

---

## File Structure

| 路径 | 职责 |
| --- | --- |
| `src/landmarks/types.ts` | 统一 `Landmark`、`Viewpoint`、`LandmarkCard`、`LandmarkPlacement` 接口与锚点计算工具 |
| `src/builders/chuanxi.ts` | 川西参数化构件库（歇山翘角青瓦顶、正脊垂脊、美人靠、木构连廊、木格栏杆、粉墙黛瓦、石阶、川西凉亭） |
| `src/builders/architectural.ts` | 现代校园共用构件（玻璃幕墙分段、立柱雨棚、入口大台阶、CanvasTexture 牌匾、景观灯柱、旗杆/景石） |
| `src/builders/foliage.ts` | `InstancedMesh` 校园林荫与银杏树阵生成器（避让建筑/道路/水体，高低画质分档） |
| `src/builders/campus.ts`, `src/builders/ground.ts`, `data/terrain-edits.json` | 地标接管白模机制、南北湖盆整平与高/低画质水体及驳岸升级 |
| `src/landmarks/gate.ts`, `library.ts`, `teaching.ts` | 核心门面与学术地标（东软大门、华天图书馆 A11、A1 教学楼含 IT 廊桥与 9 点钟楼） |
| `src/landmarks/sovo.ts`, `lake-corridor.ts`, `plaza.ts` | 创新与景观地标（SOVO 创新创业中心、湖畔川西连廊与亭桥、银杏中央广场） |
| `src/landmarks/dorm.ts`, `canteen.ts`, `track.ts`, `gym.ts`, `activity-center.ts`, `index.ts` | 生活/运动/中等精度地标与全部 11 地标注册表 `ALL_LANDMARKS` |
| `src/ui/pins.ts`, `src/ui/landmark-card.ts` | 3D 屏幕投影地标图钉层与玻璃态导览简介卡片（多 `viewpoint` 切换） |
| `src/core/navigation.ts`, `src/ui/hud.ts`, `src/main.ts`, `src/style.css` | `flyToViewpoint`、地标装配、图钉/卡片/画质联动 |
| `tests/chuanxi.test.ts`, `foliage.test.ts`, `landmarks-*.test.ts`, `landmark-ui.test.ts`, `walkability.test.ts` | 构件、树阵、11 地标、UI 与全校可达性回归测试 |

---

### Task 1: 地标接口框架、川西与现代参数化构件库、建筑接管机制

**Files:**
- Create: `src/landmarks/types.ts`
- Create: `src/builders/chuanxi.ts`
- Create: `src/builders/architectural.ts`
- Modify: `src/builders/campus.ts`
- Test: `tests/chuanxi.test.ts`
- Modify: `tests/builders.test.ts`

**Interfaces:**
- Produces (`src/landmarks/types.ts`):
  - `export interface Viewpoint { id: string; label: string; mode: 'aerial' | 'walk'; target: Point2D; yaw: number; pitch: number; radius: number }`
  - `export interface LandmarkCard { title: string; subtitle: string; tier: 'hero' | 'medium'; intro: string; highlights: string[]; photo?: string }`
  - `export interface LandmarkPlacement { id: LandmarkId; anchor: LandmarkAnchor; building?: BuildingFeature; polygon?: PolygonFeature; center: Point2D; width: number; depth: number; yaw: number; baseY: number; minGroundY: number; floors: number; height: number }`
  - `export interface LandmarkBuildInput { ctx: BuildContext; placement: LandmarkPlacement; terrain: TerrainSampler; quality: 'high' | 'low' }`
  - `export interface Landmark { readonly id: LandmarkId; build(input: LandmarkBuildInput): void; colliders(placement: LandmarkPlacement): Collider[]; card: LandmarkCard; viewpoints(placement: LandmarkPlacement): Viewpoint[] }`
  - `export function computeLandmarkPlacement(opts: { id: LandmarkId; data: CampusData; terrain: TerrainSampler }): LandmarkPlacement`
- Produces (`src/builders/chuanxi.ts`):
  - `addChuanxiRoof(ctx, opts)`（歇山翘角青瓦顶 + 正脊/垂脊/挑檐椽条）
  - `addCorridorBay(ctx, opts)`（单跨/多跨川西连廊：基座、木柱、枋梁、美人靠、木格栏杆、青瓦双坡顶）
  - `addChuanxiPavilion(ctx, opts)`（四角/八角川西观景亭：台基、红木柱、坐凳、重檐/单檐翘角顶）
  - `addStoneSteps(ctx, opts)`（石质踏步与侧栏）
- Produces (`src/builders/architectural.ts`):
  - `createSignTexture(opts: { text: string; subtext?: string; bgColor: string; fgColor: string; accentColor?: string; width?: number; height?: number }): THREE.CanvasTexture | null`（Node 无 DOM 时安全降级 `null`）
  - `addSignBoard(ctx, opts)`、`addCurtainWallBlock(ctx, opts)`、`addEntranceCanopy(ctx, opts)`、`addLampPost(ctx, opts)`、`addBench(ctx, opts)`
- Modifies (`src/builders/campus.ts`):
  - `buildCampus` 增加可选参数 `landmarks?: readonly Landmark[]`，自动跳过已被精建地标接管的普通白模建筑，记录 `landmarkCount` 与 `viewpointMap`，并合批每个地标的 `BuildContext` 与注册 `landmark.colliders(placement)`。

- [ ] **Step 1: 编写构件库与接管机制失败测试（`tests/chuanxi.test.ts` 与 `tests/builders.test.ts` 扩展）**
  - 验证 `computeLandmarkPlacement` 对全部 11 个地标产出合法有限的 `center`/`width`/`depth`/`yaw`/`baseY`；
  - 验证 `addChuanxiRoof`、`addCorridorBay`、`addChuanxiPavilion`、`addStoneSteps` 与 `addCurtainWallBlock`/`addSignBoard` 在 `BuildContext.finish()` 后生成有效非空、有限顶点的合批几何体，且 `createSignTexture` 在 Node 下安全返回 `null`；
  - 验证向 `buildCampus` 传入自定义 `Landmark` mock 后，该地标对应的白模楼栋被跳过不再重复生成，且其自定义网格与碰撞体正确挂入场景。
- [ ] **Step 2: 运行测试确认失败**
  - Run: `npx vitest run tests/chuanxi.test.ts tests/builders.test.ts`
  - Expected: FAIL
- [ ] **Step 3: 实现 `src/landmarks/types.ts`、`src/builders/chuanxi.ts`、`src/builders/architectural.ts` 并扩展 `src/builders/campus.ts`**
- [ ] **Step 4: 运行类型检查与测试确认通过**
  - Run: `npx tsc --noEmit && npx vitest run tests/chuanxi.test.ts tests/builders.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit**
  - `git add src/landmarks/types.ts src/builders/chuanxi.ts src/builders/architectural.ts src/builders/campus.ts tests/chuanxi.test.ts tests/builders.test.ts`
  - `git commit -m "feat(m2): 建立地标接口框架、川西与现代参数化构件库及白模接管机制"`

---

### Task 2: 湖盆地形整平、高/低画质水面驳岸与 `InstancedMesh` 校园林荫树阵

**Files:**
- Modify: `data/terrain-edits.json`
- Modify: `src/builders/ground.ts`
- Create: `src/builders/foliage.ts`
- Modify: `src/builders/campus.ts`
- Test: `tests/foliage.test.ts`
- Modify: `tests/terrain.test.ts`

**Interfaces:**
- Consumes: `CampusData`, `TerrainSampler`, `CollisionWorld`
- Produces (`src/builders/foliage.ts`):
  - `export interface FoliageResult { group: THREE.Group; treeCount: number; drawCalls: number }`
  - `export function buildCampusFoliage(opts: { data: CampusData; terrain: TerrainSampler; collision: CollisionWorld; quality: 'high' | 'low' }): FoliageResult`

- [ ] **Step 1: 编写湖盆平整与树阵测试（`tests/foliage.test.ts` + `tests/terrain.test.ts` 扩展）**
  - 验证南北湖区域经 `terrain-edits.json` 整平后，湖面顶点保持近似水平（波幅 `< 0.15 m`），且与湖畔广场/道路保持平滑过渡；
  - 验证 `buildCampusFoliage` 使用 `InstancedMesh` 生成树干与树冠（drawCalls `<= 6`），`'high'` 档树量明显高于 `'low'` 档；
  - 验证任何一棵树的树干中心均不落入建筑轮廓、道路带、水体或 11 个地标 `landingPoint` 半径 `3 m` 范围内（Review Focus #1）。
- [ ] **Step 2: 运行测试确认失败**
  - Run: `npx vitest run tests/foliage.test.ts tests/terrain.test.ts`
  - Expected: FAIL
- [ ] **Step 3: 更新 `data/terrain-edits.json`、`src/builders/ground.ts` 并实现 `src/builders/foliage.ts` 与 `campus.ts` 接入**
  - 南北湖按各自合理水面标高（参考湖心附近 DEM 与 `plaza-lake-promenade` 标高）压平湖盆，边缘设 `blendMeters` 自然缓坡，并为湖岸增加一圈低矮青石驳岸线；高画质水面启用更高光泽度/环境反光质感，低画质保持零透明/低开销。
  - `foliage.ts` 使用确定性伪随机（固定 seed，零随机抖动），沿校园绿地、主干道两侧行道树位及广场周边布置常绿乔木与银杏树（两种冠型/配色），全部打包为 `InstancedMesh`，并仅对宽树干外围可选或安全避开路网不阻挡通行。
- [ ] **Step 4: 运行验证**
  - Run: `npx tsc --noEmit && npx vitest run tests/foliage.test.ts tests/terrain.test.ts tests/builders.test.ts tests/walkability.test.ts`
  - Expected: PASS（含全部 10 条步行路线不受树阵与湖盆调整影响）
- [ ] **Step 5: Commit**
  - `git add data/terrain-edits.json src/builders/ground.ts src/builders/foliage.ts src/builders/campus.ts tests/foliage.test.ts tests/terrain.test.ts`
  - `git commit -m "feat(env): 整平南北湖盆升级水面驳岸并新增 InstancedMesh 校园林荫树阵"`

---

### Task 3: 核心门面与学术地标精建（`gate` 东软大门、`library` 华天图书馆、`teaching` A1 教学楼）

**Files:**
- Create: `src/landmarks/gate.ts`
- Create: `src/landmarks/library.ts`
- Create: `src/landmarks/teaching.ts`
- Test: `tests/landmarks-core.test.ts`

**Interfaces:**
- Consumes: `Landmark`（Task 1）, `chuanxi.ts`, `architectural.ts`
- Produces: `gateLandmark: Landmark`, `libraryLandmark: Landmark`, `teachingLandmark: Landmark`

- [ ] **Step 1: 编写 3 个核心地标测试 `tests/landmarks-core.test.ts`**
  - 验证 3 个地标均符合 `Landmark` 契约，含非空中文 `card`（`title`/`intro`/`highlights`）及 `>= 2` 个有限坐标 `viewpoints`；
  - 验证 `gateLandmark` 仅在左右两侧门柱/岗亭处注册碰撞体，**中央车行与步行通道保持完全开放可穿越**（Review Focus #1），且底座延伸至 `minGroundY - 1.5 m` 无坡地悬空（Review Focus #2）；
  - 验证 `libraryLandmark` 与 `teachingLandmark` 的碰撞体均不阻塞自身 `landingPoint`，且包围盒尺度合理贴合 GeoJSON 轮廓。
- [ ] **Step 2: 运行测试确认失败**
  - Run: `npx vitest run tests/landmarks-core.test.ts`
  - Expected: FAIL
- [ ] **Step 3: 实现 `gate.ts`、`library.ts`、`teaching.ts`**
  - `gate.ts`（东软大门）：对称深灰石材主门柱 + 两侧门卫岗亭 + 川西现代融合大挑檐门楼 + 规范文字门匾 `"成都东软学院"`（无校徽）+ 两侧迎宾花坛与石墩。
  - `library.ts`（华天图书馆 A11）：5 层现代主楼（大面积通透蓝灰玻璃幕墙 + 浅灰白石材竖向肋柱 + 宽阔入口石台阶与双层挑檐柱廊 + `"华天图书馆"` 牌匾 + 屋顶玻璃采光顶与女儿墙）。
  - `teaching.ts`（A1 教学楼）：5 层教学主楼（明快灰白外墙 + 水平遮阳线条 + 招牌 **"IT" 字母造型立面/空中廊桥装饰** + 底部波纹腰线 + 屋顶标志性**钟楼与指向 9 点钟的时钟表盘**）。
- [ ] **Step 4: 运行测试确认通过**
  - Run: `npx tsc --noEmit && npx vitest run tests/landmarks-core.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit**
  - `git add src/landmarks/gate.ts src/landmarks/library.ts src/landmarks/teaching.ts tests/landmarks-core.test.ts`
  - `git commit -m "feat(landmarks): 精建东软大门、华天图书馆与 A1 教学楼地标模块"`

---

### Task 4: 创新与景观地标精建（`sovo` SOVO 创新创业中心、`lake-corridor` 湖畔川西连廊与桥、`plaza` 银杏中央广场）

**Files:**
- Create: `src/landmarks/sovo.ts`
- Create: `src/landmarks/lake-corridor.ts`
- Create: `src/landmarks/plaza.ts`
- Test: `tests/landmarks-landscape.test.ts`

**Interfaces:**
- Consumes: `Landmark`（Task 1）, `chuanxi.ts`, `architectural.ts`
- Produces: `sovoLandmark: Landmark`, `lakeCorridorLandmark: Landmark`, `plazaLandmark: Landmark`

- [ ] **Step 1: 编写 3 个创新与景观地标测试 `tests/landmarks-landscape.test.ts`**
  - 验证 3 个地标均产出有效合批网格、中文 `card` 与 `>= 2` 个 `viewpoints`；
  - 验证 `plazaLandmark`（开放广场）不封堵 `plaza` `landingPoint` 及贯穿广场的主轴人行路径，雕塑底座等小型障碍碰撞准确；
  - 验证 `lakeCorridorLandmark` 在 `plaza-lake-promenade` 区域保持主步行栈道畅通，亭柱/连廊侧栏不封死 `landingPoint`。
- [ ] **Step 2: 运行测试确认失败**
  - Run: `npx vitest run tests/landmarks-landscape.test.ts`
  - Expected: FAIL
- [ ] **Step 3: 实现 `sovo.ts`、`lake-corridor.ts`、`plaza.ts`**
  - `sovo.ts`（SOVO 创新创业中心）：4 层现代工业极简双创大楼（灰白错落体量 + 大面积通透落地窗 + 橙/青双创活力色彩飘带 + 入口玻璃雨棚 + 立体 `"SOVO"` 标识与屋顶露台围栏）。
  - `lake-corridor.ts`（湖畔川西连廊）：复用 `chuanxi.ts` 构件，沿湖心观景平台打造多跨川西歇山翘角青瓦长廊（深栗木柱、美人靠、木格栏杆、亲水石阶），并在湖畔端头加建一座川西四角/八角观景亭与低矮景观拱桥连接水岸。
  - `plaza.ts`（银杏中央广场）：双色几何拼花石材铺装、对称抬升石砌树池、中央现代校园景石/几何雕塑（"智汇青城"意象，不含校徽）、环绕木石休憩长椅与景观灯柱。
- [ ] **Step 4: 运行测试确认通过**
  - Run: `npx tsc --noEmit && npx vitest run tests/landmarks-landscape.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit**
  - `git add src/landmarks/sovo.ts src/landmarks/lake-corridor.ts src/landmarks/plaza.ts tests/landmarks-landscape.test.ts`
  - `git commit -m "feat(landmarks): 精建 SOVO 创新创业中心、湖畔川西连廊与银杏中央广场"`

---

### Task 5: 生活、运动与中等精度地标（`dorm`、`canteen`、`track`、`gym`、`activity-center`）及 11 地标总注册表

**Files:**
- Create: `src/landmarks/dorm.ts`
- Create: `src/landmarks/canteen.ts`
- Create: `src/landmarks/track.ts`
- Create: `src/landmarks/gym.ts`
- Create: `src/landmarks/activity-center.ts`
- Create: `src/landmarks/index.ts`
- Test: `tests/landmarks-campus.test.ts`

**Interfaces:**
- Consumes: `Landmark`, `LANDMARK_IDS`
- Produces (`src/landmarks/index.ts`):
  - `export const ALL_LANDMARKS: readonly Landmark[]`（严格覆盖全部 11 个 `LANDMARK_IDS`，无遗漏无重复）
  - `export function getLandmarkById(id: LandmarkId): Landmark | undefined`

- [ ] **Step 1: 编写 5 个地标与总注册表测试 `tests/landmarks-campus.test.ts`**
  - 验证 `ALL_LANDMARKS` 恰好包含全部 11 个 `LANDMARK_IDS`（9 个 `tier: 'hero'` + 2 个 `tier: 'medium'`）；
  - 验证全部 11 个地标传入 `buildCampus({ data, terrain, collision, quality: 'high', landmarks: ALL_LANDMARKS })` 后：总 `drawCalls <= 80`，全部 11 个 `landingPoint` 均未被碰撞体阻塞。
- [ ] **Step 2: 运行测试确认失败**
  - Run: `npx vitest run tests/landmarks-campus.test.ts`
  - Expected: FAIL
- [ ] **Step 3: 实现 5 个地标模块与 `src/landmarks/index.ts`**
  - `dorm.ts`（学生公寓）：6 层川西坡顶宿舍楼（米白粉墙 + 黛瓦双坡顶 + 整齐突出阳台与护栏 + 空调位格栅 + 首层入口雨棚与停车棚）。
  - `canteen.ts`（第一食堂 / B1 餐厅）：3 层川西风味食堂（坡顶挑檐 + 首二层通透落地玻璃窗 + 入口宽台阶与遮阳雨棚 + `"第一食堂"` 牌匾）。
  - `track.ts`（田径运动场）：400 m 红色塑胶跑道（含白色跑道分道线）、中央翠绿足球场（含白线中圈/禁区与两座白色球门）、西侧阶梯观众看台 + 悬挑遮阳顶棚、四角高杆球场灯柱（保持跑道入口开放可走入）。
  - `gym.ts`（体育馆，中等精度）：大跨度弧形/折板深色金属屋顶、竖向立柱玻璃立面、入口平台台阶与 `"体育馆"` 牌匾。
  - `activity-center.ts`（学生活动中心，中等精度）：3 层川西歇山大屋顶 + 现代玻璃立面 + 首层柱廊与台阶。
- [ ] **Step 4: 运行测试确认通过**
  - Run: `npx tsc --noEmit && npx vitest run tests/landmarks-campus.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit**
  - `git add src/landmarks/dorm.ts src/landmarks/canteen.ts src/landmarks/track.ts src/landmarks/gym.ts src/landmarks/activity-center.ts src/landmarks/index.ts tests/landmarks-campus.test.ts`
  - `git commit -m "feat(landmarks): 完成学生公寓、食堂、田径场、体育馆与学生活动中心及总注册表"`

---

### Task 6: 3D 地标图钉、导览简介卡片、多机位 `viewpoint` 切换与全链路装配

**Files:**
- Create: `src/ui/pins.ts`
- Create: `src/ui/landmark-card.ts`
- Modify: `src/core/navigation.ts`
- Modify: `src/ui/hud.ts`
- Modify: `src/main.ts`
- Modify: `src/style.css`
- Test: `tests/landmark-ui.test.ts`

**Interfaces:**
- Modifies (`src/core/navigation.ts`):
  - 新增 `flyToViewpoint(vp: Viewpoint, instant?: boolean): void`（支持任意 `aerial` / `walk` 机位平滑飞行，校验坐标有限且相机高度不穿地）
- Produces (`src/ui/pins.ts`):
  - `export interface PinItem { id: LandmarkId; title: string; tier: 'hero' | 'medium'; worldPos: THREE.Vector3 }`
  - `export function projectPinToScreen(worldPos: THREE.Vector3, camera: THREE.Camera, width: number, height: number): { visible: boolean; x: number; y: number; distance: number }`
  - `export function mountPins(opts: { container: HTMLElement; items: PinItem[]; onSelect: (id: LandmarkId) => void }): { update(camera: THREE.Camera, width: number, height: number): void; setVisible(v: boolean): void; setActive(id: LandmarkId | null): void; dispose(): void }`
- Produces (`src/ui/landmark-card.ts`):
  - `export function mountLandmarkCard(opts: { container: HTMLElement; onSelectViewpoint: (vp: Viewpoint) => void; onWalkHere: (id: LandmarkId) => void; onClose?: () => void }): { show(id: LandmarkId, card: LandmarkCard, viewpoints: Viewpoint[], activeViewpointId?: string): void; hide(): void; isOpen(): boolean; dispose(): void }`

- [ ] **Step 1: 编写图钉投影与导览卡片测试 `tests/landmark-ui.test.ts`**
  - 验证 `projectPinToScreen` 对相机正前方目标返回 `visible: true` 及合理屏幕坐标，对**相机背后目标（NDC `z > 1`）返回 `visible: false`**（Review Focus #3），对屏幕外目标返回 `visible: false`；
  - 验证 `mountLandmarkCard` 使用 `textContent` 安全渲染标题/简介/看点（零 `innerHTML`），切换不同 `viewpoint` 触发回调并更新激活态，点击关闭或 `hide()` 正常收起；
  - 验证 `Navigator.flyToViewpoint` 可精确飞往 `aerial` 与 `walk` 两种 `Viewpoint` 且随时可被用户输入打断。
- [ ] **Step 2: 运行测试确认失败**
  - Run: `npx vitest run tests/landmark-ui.test.ts`
  - Expected: FAIL
- [ ] **Step 3: 实现 `src/ui/pins.ts`、`src/ui/landmark-card.ts` 并装配 `navigation.ts`、`hud.ts`、`main.ts`、`style.css`**
  - 3D 图钉层仅在俯瞰态或用户开启时显示（新增 HUD `地标图钉 L` 开关按钮与 `KeyL` 快捷键）；打开小地图或地标抽屉时自动暂停图钉点击；
  - 点击 3D 图钉或地标抽屉中的地标时：相机平滑飞往该地标主 `viewpoint`，同时在左下/右下优雅弹出玻璃态导览卡片（不遮挡主体建筑，移动端自动收窄在底部且不与摇杆冲突），卡片内提供多个机位切换按钮（如"正门远景" / "近景仰视" / "落脚步行"）；
  - `main.ts` 接入 `ALL_LANDMARKS` 与高/低画质联动（切换画质时同步更新地形/树阵/水面并重置阴影，妥善释放旧几何与材质避免 GPU 内存泄漏）。
- [ ] **Step 4: 运行类型检查与全量测试**
  - Run: `npx tsc --noEmit && npx vitest run`
  - Expected: PASS
- [ ] **Step 5: Commit**
  - `git add src/ui/pins.ts src/ui/landmark-card.ts src/core/navigation.ts src/ui/hud.ts src/main.ts src/style.css tests/landmark-ui.test.ts`
  - `git commit -m "feat(ui): 接入 3D 地标图钉、导览简介卡片与多机位 viewpoint 切换"`

---

### Task 7: M2 全校可达性回归、体积门禁与多地标实机截图验收

**Files:**
- Modify: `tests/walkability.test.ts`
- Modify: `package.json`（可选补充 `verify:m2` 或将 `npx tsc --noEmit` 纳入 `verify:m1` 同步升级为 `verify`）

**Interfaces:**
- Consumes: `ALL_LANDMARKS`, `buildCampus`, `Navigator`, `verifyBuildArtifacts`

- [ ] **Step 1: 升级 `tests/walkability.test.ts` 接入 `ALL_LANDMARKS`**
  - 在真实校园可达性回归中传入 `landmarks: ALL_LANDMARKS`（替换原来的纯白模），验证：
    - 全部 11 个精建地标及林荫树阵加载后，从 `gate` 出发经路网步行到其余 10 个地标 10/10 全部可达、零碰撞、零踏水、单帧 `|Δy| < 1.0 m`；
    - 全校精建后 `stats.drawCalls <= 80`；
    - 全部 11 个地标的所有 `viewpoints` 坐标有限且相机不穿入地形以下。
- [ ] **Step 2: 运行全量自动化门禁**
  - Run: `npx tsc --noEmit && npm run verify:m1`
  - Expected: 全量测试 PASS，单文件 `release/漫游青城.html <= 10 MB`，在线首屏 `dist/ <= 3 MB`，零 `refs/` 泄露，零根绝对 `/assets/` 路径。
- [ ] **Step 3: 浏览器实机多地标视觉截图验收**
  - 启动本地开发服务，在浏览器中逐一核验并截图（0 Console/WebGL 报错）：
    1. PC 全景俯瞰（含 3D 地标图钉、林荫树阵与水平南北湖）
    2. 东软大门 + 导览卡片（点击图钉触发）
    3. 华天图书馆 + 切换第二机位 `viewpoint`
    4. A1 教学楼（核验 IT 廊桥与 9 点钟楼）与 SOVO 创新创业中心
    5. 湖畔川西连廊与观景亭 + 银杏中央广场
    6. 田径运动场（跑道、足球场、看台）
    7. Mobile 390×844 地标导览卡片与步行摇杆无重叠验证。
- [ ] **Step 4: Commit M2 回归验收**
  - `git add tests/walkability.test.ts package.json`
  - `git commit -m "test(m2): 升级 11 精建地标步行可达性回归与全量门禁"`
