import { readFileSync } from 'node:fs'

/** Dockerfile の pnpm イメージのタグと package.json の packageManager の pnpm 版が一致することを検証する */
describe('pnpm の版', () => {
  it('Dockerfile のタグと packageManager が一致する', () => {
    const dockerfile = readFileSync('Dockerfile', 'utf8')
    const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
      packageManager: string
    }

    const dockerVersion =
      /^FROM ghcr\.io\/pnpm\/pnpm:(\d+\.\d+\.\d+)-alpine AS pnpm$/m.exec(
        dockerfile
      )?.[1]
    const packageManagerVersion = /^pnpm@(\d+\.\d+\.\d+)\+/.exec(
      packageJson.packageManager
    )?.[1]

    expect(dockerVersion).toBeDefined()
    expect(packageManagerVersion).toBeDefined()
    expect(dockerVersion).toBe(packageManagerVersion)
  })
})
