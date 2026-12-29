import { describe, it, expect } from 'vitest'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verifyBuildArtifacts } from '../tools/verify-build.mjs'

const MARKER = '个人作品 · 非官方'
const VALID_SINGLE_HTML = `<!doctype html><html><body>${MARKER}</body></html>`
const VALID_DIST_INDEX = '<!doctype html><html><body>ok</body></html>'

async function withTempBuildDir(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'nsu-build-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

describe('verifyBuildArtifacts', () => {
  it('rejects single-file HTML with external script', async () => {
    await withTempBuildDir(async (dir) => {
      const singlePath = join(dir, 'single.html')
      await writeFile(singlePath, `<html><script src="app.js"></script>${MARKER}</html>`)
      await writeFile(join(dir, 'index.html'), VALID_DIST_INDEX)
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/外链 script/)
    })
  })

  it('rejects single-file HTML with external stylesheet', async () => {
    await withTempBuildDir(async (dir) => {
      const singlePath = join(dir, 'single.html')
      await writeFile(singlePath, `<html><link href="app.css" rel="stylesheet">${MARKER}</html>`)
      await writeFile(join(dir, 'index.html'), VALID_DIST_INDEX)
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/外链 stylesheet/)
    })
  })

  it('rejects single-file HTML with refs/ leakage', async () => {
    await withTempBuildDir(async (dir) => {
      const singlePath = join(dir, 'single.html')
      await writeFile(singlePath, `<html><body>refs/sat.jpg ${MARKER}</body></html>`)
      await writeFile(join(dir, 'index.html'), VALID_DIST_INDEX)
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/单文件.*refs\//)
    })
  })

  it('rejects single-file HTML missing unofficial marker', async () => {
    await withTempBuildDir(async (dir) => {
      const singlePath = join(dir, 'single.html')
      await writeFile(singlePath, '<!doctype html><html><body>no marker</body></html>')
      await writeFile(join(dir, 'index.html'), VALID_DIST_INDEX)
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/缺少必需声明: 个人作品 · 非官方/)
    })
  })

  it('rejects single-file HTML larger than 10MB', async () => {
    await withTempBuildDir(async (dir) => {
      const singlePath = join(dir, 'huge.html')
      const body = MARKER + 'a'.repeat(10 * 1024 * 1024 + 1)
      await writeFile(singlePath, body)
      await writeFile(join(dir, 'index.html'), VALID_DIST_INDEX)
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/单文件产物体积超限/)
    })
  })

  it('sums deduplicated local initial JS/CSS assets while ignoring external URLs and data-src', async () => {
    await withTempBuildDir(async (dir) => {
      const assetsDir = join(dir, 'assets')
      await mkdir(assetsDir)
      const jsContent = 'console.log("app");'
      const threeContent = 'export const THREE = 1;'
      const cssContent = 'body{margin:0}'
      await writeFile(join(assetsDir, 'app.js'), jsContent)
      await writeFile(join(assetsDir, 'three.js'), threeContent)
      await writeFile(join(assetsDir, 'style.css'), cssContent)

      const singlePath = join(dir, 'ok.html')
      await writeFile(singlePath, VALID_SINGLE_HTML)
      await writeFile(
        join(dir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<script type="module" data-src="./assets/ignored.js" src="./assets/app.js?v=1"></script>',
          '<script type="module" src="./assets/app.js"></script>',
          '<script src="https://example.com/ext.js"></script>',
          '<link rel="modulepreload" href="./assets/three.js">',
          '<link href="./assets/style.css" rel="stylesheet">',
          '<link href="https://example.com/ext.css" rel="stylesheet">',
          '</head><body>ok</body></html>',
        ].join(''),
      )

      const stats = await verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath })
      const expectedBytes =
        Buffer.byteLength(jsContent) +
        Buffer.byteLength(threeContent) +
        Buffer.byteLength(cssContent)
      expect(stats.singleFileBytes).toBe(Buffer.byteLength(VALID_SINGLE_HTML))
      expect(stats.onlineInitialBytes).toBe(expectedBytes)
    })
  })

  it('rejects dist/index.html asset path traversal', async () => {
    await withTempBuildDir(async (dir) => {
      const singlePath = join(dir, 'ok.html')
      await writeFile(singlePath, VALID_SINGLE_HTML)
      await writeFile(
        join(dir, 'index.html'),
        '<!doctype html><html><script src="../secret.js"></script></html>',
      )
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/路径越界/)
    })
  })

  it('rejects dist/index.html containing refs/ leakage', async () => {
    await withTempBuildDir(async (dir) => {
      const singlePath = join(dir, 'ok.html')
      await writeFile(singlePath, VALID_SINGLE_HTML)
      await writeFile(
        join(dir, 'index.html'),
        '<!doctype html><html><body>refs/campus.jpg</body></html>',
      )
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/index\.html.*refs\//)
    })
  })

  it('rejects dist referenced JS/CSS asset containing refs/ leakage', async () => {
    await withTempBuildDir(async (dir) => {
      const assetsDir = join(dir, 'assets')
      await mkdir(assetsDir)
      await writeFile(join(assetsDir, 'app.js'), 'const url = "refs/secret.png";')
      const singlePath = join(dir, 'ok.html')
      await writeFile(singlePath, VALID_SINGLE_HTML)
      await writeFile(
        join(dir, 'index.html'),
        '<!doctype html><html><script type="module" src="./assets/app.js"></script></html>',
      )
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/在线构建资产.*refs\//)
    })
  })

  it('rejects dist/index.html using root-absolute /assets/ paths', async () => {
    await withTempBuildDir(async (dir) => {
      const assetsDir = join(dir, 'assets')
      await mkdir(assetsDir)
      await writeFile(join(assetsDir, 'app.js'), 'console.log("ok")')
      await writeFile(join(assetsDir, 'style.css'), 'body{}')
      const singlePath = join(dir, 'ok.html')
      await writeFile(singlePath, VALID_SINGLE_HTML)

      await writeFile(
        join(dir, 'index.html'),
        '<!doctype html><html><script type="module" src="/assets/app.js"></script></html>',
      )
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/\/assets\//)

      await writeFile(
        join(dir, 'index.html'),
        "<!doctype html><html><link rel='stylesheet' href='/assets/style.css'></html>",
      )
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/\/assets\//)
    })
  })

  it('rejects online initial JS/CSS assets larger than 3MB', async () => {
    await withTempBuildDir(async (dir) => {
      const assetsDir = join(dir, 'assets')
      await mkdir(assetsDir)
      await writeFile(join(assetsDir, 'bundle.js'), 'x'.repeat(3 * 1024 * 1024 + 1))
      const singlePath = join(dir, 'ok.html')
      await writeFile(singlePath, VALID_SINGLE_HTML)
      await writeFile(
        join(dir, 'index.html'),
        '<!doctype html><html><script type="module" src="./assets/bundle.js"></script></html>',
      )
      await expect(
        verifyBuildArtifacts({ distDir: dir, singleFilePath: singlePath }),
      ).rejects.toThrow(/在线版首屏 JS\/CSS 体积超限/)
    })
  })
})
