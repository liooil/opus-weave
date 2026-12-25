import { test, expect } from 'bun:test'
import { AI_CONFIG_KEY, AiCredentials, credentialScope, loadPublicConfig, publicConfig } from '../web/state/ai-credentials.ts'
import { createOwtWithAi } from '../domain/ai/owt-ai.ts'
import { discoverAiModels, aiRequestHeaders } from '../domain/ai/providers.ts'

function memory() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
}

test('legacy migration keeps options but never reuses a key without consent', () => {
  const store = memory()
  store.setItem(AI_CONFIG_KEY, JSON.stringify({ apiKey: 'fake', model: 'demo' }))
  expect(loadPublicConfig(store)).toEqual({ model: 'demo' })
  expect(store.getItem(AI_CONFIG_KEY)).not.toContain('fake')
  expect(publicConfig({ apiKey: 'fake', model: 'demo' })).toEqual({ model: 'demo' })
})

test('only opt-in credentials survive reload and only matching services authenticate discovery and chat', async () => {
  const store = memory()
  const session = new AiCredentials(store)
  const url = 'https://model.test/v1'
  const scope = credentialScope('custom', url)
  expect(scope).toBe(credentialScope('custom', 'https://MODEL.test:443/v1/'))
  session.select(scope)
  session.update(scope, 'fake', false)
  expect(session.key(scope)).toBe('fake')
  expect(new AiCredentials(store).select(scope)).toBe('')
  session.update(scope, 'fake', true)
  const next = new AiCredentials(store)
  for (const [provider, baseUrl] of [['custom', url], ['custom', 'http://model.test/v1'], ['custom', url + '/other'], ['openai', url], ['ollama', 'http://localhost:11434'], ['custom', 'https://other.test/v1'],
    ['managed', url], ['opusweave-managed', url], ['custom', 'https://ai.xiteng.site/v1']] as const) {
    const target = credentialScope(provider, baseUrl)
    if (target !== scope) expect(next.key(target)).toBeUndefined()
    next.select(target)
    const config = { baseUrl, apiKey: next.key(target) }
    const expected = target === scope ? 'Bearer fake' : null
    expect(new Headers(aiRequestHeaders(config)).get('authorization')).toBe(expected)
    const headers: Headers[] = []
    await discoverAiModels(config, { fetcher: (async (_, init) => {
      expect(init?.redirect).toBe('error')
      headers.push(new Headers(init?.headers))
      return Response.json({ data: [{ id: 'test' }], models: [{ name: 'test' }] })
    }) as typeof fetch })
    expect(headers[0]!.get('authorization')).toBe(expected)
    await createOwtWithAi({ ...config, model: 'test', protocol: 'openai-chat-completions' },
      { task: 'prompt', currentOwt: '', instruction: 'test' }, { fetcher: (async (_, init) => {
        expect(init?.redirect).toBe('error')
        expect(new Headers(init?.headers).get('authorization')).toBe(expected)
        return Response.json({ choices: [{ message: { content: 'test' } }] })
      }) as typeof fetch })
  }
  next.select(scope)
  next.update(scope, '', false)
  expect(new AiCredentials(store).select(scope)).toBe('')
})
