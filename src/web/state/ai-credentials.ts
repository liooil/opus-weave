import { MANAGED_PROVIDER, MANAGED_PROVIDER_ID } from '../managed-provider.ts'

const managedHost = new URL(MANAGED_PROVIDER.api).hostname
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export const AI_CONFIG_KEY = 'opusweave.ai.config'

export function publicConfig<T extends { apiKey?: string }>(config: T): Omit<T, 'apiKey'> {
  const { apiKey, ...options } = config
  return options
}

export function loadPublicConfig(store: Store) {
  const config = JSON.parse(store.getItem(AI_CONFIG_KEY) ?? '{}')
  const clean = publicConfig(config)
  if ('apiKey' in config) store.setItem(AI_CONFIG_KEY, JSON.stringify(clean))
  return clean
}

// Scope even session-only keys. A programmatic endpoint change must fail closed.
export function credentialScope(provider: string, endpoint: string): string {
  if (!provider || provider === 'managed' || provider === MANAGED_PROVIDER_ID || provider === 'ollama' || provider === 'llamacpp') return ''
  try {
    if (!/^https?:\/\//i.test(endpoint.trim())) return ''
    const url = new URL(endpoint)
    if (url.hostname === managedHost) return ''
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) return ''
    return 'opusweave.ai.key.' + provider + ':' + url.origin + url.pathname.replace(/\/+$/, '')
  } catch { return '' }
}

export class AiCredentials {
  private scope = ''
  private value = ''
  remembered = false

  constructor(private readonly store: Store) {}

  select(scope: string): string {
    if (this.scope !== scope) {
      this.scope = scope
      this.value = ''
      this.remembered = false
      if (scope) this.value = this.store.getItem(scope) ?? ''
      this.remembered = !!this.value
    }
    return this.value
  }

  key(scope: string): string | undefined {
    return scope && this.scope === scope && this.value ? this.value : undefined
  }

  update(scope: string, value: string, remember: boolean): void {
    if (!scope || scope !== this.scope) return
    this.value = value
    this.remembered = remember && !!value
    if (this.remembered) this.store.setItem(scope, value)
    else this.store.removeItem(scope)
  }
}
