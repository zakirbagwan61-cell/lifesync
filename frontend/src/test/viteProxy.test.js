import { afterEach, describe, expect, it, vi } from 'vitest'

// The development proxy settings in vite.config.js.
const loadProxy = async (target) => {
  vi.stubEnv('API_PROXY_TARGET', target)
  vi.resetModules()
  const { default: config } = await import('../../vite.config.js')
  return Object.entries(config.server.proxy)
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('Vite development proxy', () => {
  it("forwards to the backend's default local address", async () => {
    const [[, options]] = await loadProxy(undefined)
    expect(options.target).toBe('http://127.0.0.1:5000')
  })

  it('can be pointed at another port from the shell', async () => {
    const [[, options]] = await loadProxy('http://127.0.0.1:5055')
    expect(options.target).toBe('http://127.0.0.1:5055')
  })

  it('forwards API paths only', async () => {
    const proxy = await loadProxy(undefined)
    expect(proxy).toHaveLength(1)
    const pattern = new RegExp(proxy[0][0])
    for (const path of ['/api', '/api/health', '/api/bills?status=paid', '/api?x=1']) expect(path).toMatch(pattern)
    for (const path of ['/', '/bills', '/apiary', '/src/api/client.js']) expect(path).not.toMatch(pattern)
  })
})
