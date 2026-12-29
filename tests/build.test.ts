import { describe, it, expect } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verifyBuildArtifacts } from '../tools/verify-build.mjs'

describe('verifyBuildArtifacts', () => {
  it('rejects single-file HTML with external script or stylesheet or refs leakage', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nsu-build-'))
    try {
      const badHtml = join(dir, 'bad.html')
      await writeFile(badHtml, '<html><script src="app.js"></script>refs/sat.jpg</html>')
      await expect(verifyBuildArtifacts({ distDir: dir, singleFilePath: badHtml })).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('passes valid single-file <= 10MB and online initial assets <= 3MB', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nsu-build-'))
    try {
      const okHtml = join(dir, 'ok.html')
      await writeFile(okHtml, '<!doctype html><html><body>个人作品 · 非官方</body></html>')
      await writeFile(join(dir, 'index.html'), '<!doctype html><html><body>ok</body></html>')
      const stats = await verifyBuildArtifacts({ distDir: dir, singleFilePath: okHtml })
      expect(stats.singleFileBytes).toBeLessThanOrEqual(10 * 1024 * 1024)
      expect(stats.onlineInitialBytes).toBeLessThanOrEqual(3 * 1024 * 1024)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
