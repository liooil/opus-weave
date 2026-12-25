import { mergeAiTokenUsageSnapshots, type AiTokenUsage } from './usage.ts'
import type { AiBillingCurrency } from './pricing.ts'

export type AiProtocol = 'auto' | 'openai-responses' | 'openai-chat-completions' | 'openai-completions' | 'anthropic-messages' | 'ollama-native'

export type { AiTokenUsage } from './usage.ts'

export type AiProviderHint = 'openai' | 'anthropic' | 'ollama' | 'llama.cpp' | 'openrouter' | 'deepseek' | 'compatible'

export interface AiConnectionConfig {
  baseUrl: string
  apiKey?: string
  protocol?: AiProtocol
}

export interface AiModelInfo {
  id: string
  name: string
  provider?: string
  contextLength?: number
  inputModalities?: string[]
}

export interface AiModelDiscovery {
  provider: AiProviderHint
  protocol: Exclude<AiProtocol, 'auto'>
  models: AiModelInfo[]
}

export interface AiProviderTransportOptions {
  fetcher?: typeof fetch
  signal?: AbortSignal
}

export class AiProviderHttpError extends Error {
  readonly status: number
  readonly retryAfter?: string

  constructor(status: number, detail: string, retryAfter?: string) {
    super(`AI request failed (${status}): ${detail.slice(0, 500)}`)
    this.name = 'AiProviderHttpError'
    this.status = status
    this.retryAfter = retryAfter
  }
}

export type AiThinkingModeHint = 'adaptive' | 'enabled' | 'disabled'

export interface AiProviderRequest {
  endpoint: string
  method?: 'GET' | 'POST'
  headers: Record<string, string>
  body?: unknown
}

const REQUEST_SUFFIXES = [
  '/v1/chat/completions', '/v1/completions', '/v1/responses', '/v1/messages',
  '/api/v1/chat/completions', '/api/v1/responses', '/api/chat', '/api/generate', '/api/tags',
] as const

function requiredBaseUrl(baseUrl: string): URL {
  const value = baseUrl.trim()
  if (!value) throw new Error('AI base URL is required')
  const withProtocol = /^https?:\/\//i.test(value) ? value : `http://${value}`
  const url = new URL(withProtocol)
  url.hash = ''
  url.search = ''
  url.pathname = url.pathname.replace(/\/+$/, '')
  return url
}

export function aiProviderHint(baseUrl: string): AiProviderHint {
  const url = requiredBaseUrl(baseUrl)
  const host = url.hostname.toLowerCase()
  if (host === 'api.openai.com') return 'openai'
  if (host === 'api.anthropic.com') return 'anthropic'
  if (host === 'ai.xiteng.site' || host.endsWith('.xiteng.site')) return 'deepseek'
  if (host === 'api.deepseek.com') return 'deepseek'
  if (host === 'openrouter.ai' || host.endsWith('.openrouter.ai')) return 'openrouter'
  if (url.port === '8080') return 'llama.cpp'
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    if (url.port === '11434' || url.pathname.startsWith('/api')) return 'ollama'
  }
  return 'compatible'
}

function apiRoot(baseUrl: string, provider = aiProviderHint(baseUrl)): URL {
  const url = requiredBaseUrl(baseUrl)
  for (const suffix of REQUEST_SUFFIXES) {
    if (url.pathname.endsWith(suffix)) {
      const prefix = url.pathname.slice(0, -suffix.length)
      url.pathname = suffix.startsWith('/v1/') ? `${prefix}/v1` : suffix.startsWith('/api/v1/') ? `${prefix}/api/v1` : prefix
      break
    }
  }
  if (provider === 'openrouter') {
    if (url.pathname === '' || url.pathname === '/') url.pathname = '/api/v1'
    else if (!url.pathname.endsWith('/api/v1')) url.pathname = url.pathname.replace(/\/v1$/, '/api/v1')
  } else if (provider === 'deepseek' && url.hostname.toLowerCase() === 'api.deepseek.com') {
    url.pathname = url.pathname.replace(/\/v1$/, '')
  } else if (provider !== 'ollama' && !url.pathname.endsWith('/v1')) {
    url.pathname = `${url.pathname}/v1`.replace(/\/+/g, '/')
  }
  url.pathname = url.pathname.replace(/\/+$/, '')
  return url
}

function appendPath(root: URL, path: string): string {
  const url = new URL(root)
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
  return url.toString()
}

export function resolvedAiProtocol(config: AiConnectionConfig): Exclude<AiProtocol, 'auto'> {
  if (config.protocol && config.protocol !== 'auto') return config.protocol
  switch (aiProviderHint(config.baseUrl)) {
    case 'openai': return 'openai-responses'
    case 'anthropic': return 'anthropic-messages'
    case 'ollama': return 'ollama-native'
    case 'openrouter':
    case 'deepseek':
    case 'llama.cpp':
    case 'compatible': return 'openai-chat-completions'
  }
}

export function aiRequestEndpoint(config: AiConnectionConfig, protocol = resolvedAiProtocol(config)): string {
  const provider = aiProviderHint(config.baseUrl)
  const root = apiRoot(config.baseUrl, provider)
  switch (protocol) {
    case 'openai-responses': return appendPath(root, 'responses')
    case 'openai-chat-completions': return appendPath(root, 'chat/completions')
    case 'openai-completions': return appendPath(root, 'completions')
    case 'anthropic-messages': return appendPath(root, 'messages')
    case 'ollama-native': {
      const nativeRoot = requiredBaseUrl(config.baseUrl)
      if (nativeRoot.pathname.endsWith('/api')) return appendPath(nativeRoot, 'chat')
      nativeRoot.pathname = nativeRoot.pathname.replace(/\/v1$/, '')
      return appendPath(nativeRoot, 'api/chat')
    }
  }
}

export function aiRequestHeaders(config: AiConnectionConfig, protocol = resolvedAiProtocol(config)): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (protocol === 'anthropic-messages') {
    headers['anthropic-version'] = '2023-06-01'
    if (config.apiKey) headers['x-api-key'] = config.apiKey
  } else if (config.apiKey) {
    headers.authorization = `Bearer ${config.apiKey}`
  }
  return headers
}

/**
 * DeepSeek exposes its thinking toggle as an OpenAI-compatible extension.
 * Other OpenAI-compatible providers should not receive this provider-specific
 * field, so keep the mapping here instead of leaking it into generic bodies.
 */
export function aiThinkingParameters(baseUrl: string, thinkingMode?: AiThinkingModeHint): Record<string, unknown> {
  if (aiProviderHint(baseUrl) !== 'deepseek' || !thinkingMode) return {}
  return { thinking: { type: thinkingMode === 'disabled' ? 'disabled' : 'enabled' } }
}

/** Ask official OpenAI-compatible streaming APIs for their final usage chunk. */
export function applyAiStreamUsageParameters(
  body: Record<string, unknown>,
  config: AiConnectionConfig,
  protocol: Exclude<AiProtocol, 'auto'> = resolvedAiProtocol(config),
): Record<string, unknown> {
  if (body.stream !== true || (protocol !== 'openai-chat-completions' && protocol !== 'openai-completions')) return body
  const provider = aiProviderHint(config.baseUrl)
  if (provider !== 'openai' && provider !== 'deepseek') return body
  const existing = body.stream_options && typeof body.stream_options === 'object' && !Array.isArray(body.stream_options)
    ? body.stream_options as Record<string, unknown>
    : {}
  return { ...body, stream_options: { ...existing, include_usage: true } }
}

export async function sendAiProviderRequest(request: AiProviderRequest, options: AiProviderTransportOptions = {}): Promise<Response> {
  const fetcher = options.fetcher ?? fetch
  return fetcher(request.endpoint, {
    method: request.method ?? 'POST',
    headers: request.headers,
    redirect: 'error',
    body: request.body === undefined ? undefined : JSON.stringify(request.body),
    signal: options.signal,
  })
}

/**
 * Detect an account's billing currency when the provider exposes it without
 * creating a charge. DeepSeek's balance endpoint returns CNY or USD.
 */
export async function discoverAiBillingCurrency(
  config: AiConnectionConfig,
  options: AiProviderTransportOptions = {},
): Promise<AiBillingCurrency | undefined> {
  if (!config.baseUrl || !config.apiKey || requiredBaseUrl(config.baseUrl).hostname.toLowerCase() !== 'api.deepseek.com') return undefined
  const root = apiRoot(config.baseUrl, 'deepseek')
  const headers = aiRequestHeaders(config, 'openai-chat-completions')
  delete headers['content-type']
  const response = await sendAiProviderRequest({
    endpoint: appendPath(root, 'user/balance'),
    method: 'GET',
    headers,
  }, options)
  if (!response.ok) return undefined
  let payload: unknown
  try { payload = await response.json() } catch { return undefined }
  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { balance_infos?: unknown }).balance_infos)) return undefined
  const currencies = [...new Set((payload as { balance_infos: unknown[] }).balance_infos.flatMap((item): AiBillingCurrency[] => {
    if (!item || typeof item !== 'object') return []
    const currency = (item as { currency?: unknown }).currency
    return currency === 'CNY' || currency === 'USD' ? [currency] : []
  }))]
  return currencies.length === 1 ? currencies[0] : undefined
}

export function extractAiResponseText(protocol: Exclude<AiProtocol, 'auto'>, payload: Record<string, unknown>): string {
  let content: unknown
  if (protocol === 'openai-responses') {
    content = payload.output_text
    if (!content && Array.isArray(payload.output)) {
      content = payload.output.flatMap((item) => item && typeof item === 'object' && Array.isArray((item as { content?: unknown }).content)
        ? (item as { content: Array<{ text?: unknown }> }).content.map((part) => part.text)
        : []).find((text) => typeof text === 'string')
    }
  } else if (protocol === 'openai-completions') {
    content = (payload.choices as Array<{ text?: unknown }> | undefined)?.[0]?.text
  } else if (protocol === 'anthropic-messages') {
    content = (payload.content as Array<{ type?: unknown; text?: unknown }> | undefined)?.find((part) => part.type === 'text')?.text
  } else if (protocol === 'ollama-native') {
    content = (payload.message as { content?: unknown } | undefined)?.content
  } else {
    content = (payload.choices as Array<{ message?: { content?: unknown } }> | undefined)?.[0]?.message?.content
  }
  if (typeof content !== 'string' || !content) throw new Error('AI endpoint returned no message content')
  return content
}

function extractAiStreamDelta(protocol: Exclude<AiProtocol, 'auto'>, payload: Record<string, unknown>): string {
  if (protocol === 'openai-responses') return typeof payload.delta === 'string' ? payload.delta : ''
  if (protocol === 'anthropic-messages') {
    const delta = payload.delta as { text?: unknown } | undefined
    return typeof delta?.text === 'string' ? delta.text : ''
  }
  if (protocol === 'ollama-native') {
    const message = payload.message as { content?: unknown } | undefined
    return typeof message?.content === 'string' ? message.content : typeof payload.response === 'string' ? payload.response : ''
  }
  const choice = (payload.choices as Array<{ delta?: { content?: unknown }; text?: unknown }> | undefined)?.[0]
  return typeof choice?.delta?.content === 'string' ? choice.delta.content : typeof choice?.text === 'string' ? choice.text : ''
}

function extractAiStreamReasoningDelta(protocol: Exclude<AiProtocol, 'auto'>, payload: Record<string, unknown>): string {
  if (protocol !== 'openai-chat-completions') return ''
  const choice = (payload.choices as Array<{ delta?: { reasoning_content?: unknown } }> | undefined)?.[0]
  return typeof choice?.delta?.reasoning_content === 'string' ? choice.delta.reasoning_content : ''
}

function extractAiResponseReasoning(protocol: Exclude<AiProtocol, 'auto'>, payload: Record<string, unknown>): string {
  if (protocol !== 'openai-chat-completions') return ''
  const reasoning = (payload.choices as Array<{ message?: { reasoning_content?: unknown } }> | undefined)?.[0]?.message?.reasoning_content
  return typeof reasoning === 'string' ? reasoning : ''
}

function extractAiStreamStopReason(protocol: Exclude<AiProtocol, 'auto'>, payload: Record<string, unknown>): string | undefined {
  if (protocol === 'openai-responses') {
    const response = payload.response as { incomplete_reason?: unknown; status?: unknown } | undefined
    if (payload.type === 'response.completed' && response && typeof response.incomplete_reason === 'string') {
      return response.incomplete_reason
    }
    return undefined
  }
  if (protocol === 'anthropic-messages') {
    const delta = payload.delta as { stop_reason?: unknown } | undefined
    return typeof delta?.stop_reason === 'string' ? delta.stop_reason : undefined
  }
  if (protocol === 'ollama-native') {
    return typeof payload.done_reason === 'string' ? payload.done_reason : undefined
  }
  const choice = (payload.choices as Array<{ finish_reason?: unknown }> | undefined)?.[0]
  return typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined
}

function isMaxTokensStopReason(stopReason: string | undefined): boolean {
  return stopReason === 'length' || stopReason === 'max_tokens' || stopReason === 'max_output_tokens' || stopReason === 'MAX_TOKENS'
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : undefined
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** Normalize provider-specific usage payloads without estimating token counts. */
export function extractAiTokenUsage(
  protocol: Exclude<AiProtocol, 'auto'>,
  payload: Record<string, unknown>,
): AiTokenUsage | undefined {
  const response = protocol === 'openai-responses' ? objectValue(payload.response) ?? payload : payload
  const message = protocol === 'anthropic-messages' ? objectValue(payload.message) : undefined
  const usage = objectValue(message?.usage) ?? objectValue(response.usage)

  if (protocol === 'ollama-native') {
    const inputTokens = tokenCount(response.prompt_eval_count)
    const outputTokens = tokenCount(response.eval_count)
    if (inputTokens === undefined && outputTokens === undefined) return undefined
    const input = inputTokens ?? 0
    const output = outputTokens ?? 0
    return {
      inputTokens: input,
      cachedInputTokens: 0,
      cacheWriteInputTokens: 0,
      outputTokens: output,
      reasoningTokens: 0,
      totalTokens: input + output,
    }
  }

  if (!usage) return undefined
  if (protocol === 'anthropic-messages') {
    const ordinaryInput = tokenCount(usage.input_tokens)
    const cachedInput = tokenCount(usage.cache_read_input_tokens) ?? 0
    const cacheWriteInput = tokenCount(usage.cache_creation_input_tokens) ?? 0
    const output = tokenCount(usage.output_tokens)
    if (ordinaryInput === undefined && output === undefined && cachedInput === 0 && cacheWriteInput === 0) return undefined
    const input = (ordinaryInput ?? 0) + cachedInput + cacheWriteInput
    return {
      inputTokens: input,
      cachedInputTokens: cachedInput,
      cacheWriteInputTokens: cacheWriteInput,
      outputTokens: output ?? 0,
      reasoningTokens: 0,
      totalTokens: input + (output ?? 0),
    }
  }

  const inputDetails = objectValue(usage.input_tokens_details) ?? objectValue(usage.prompt_tokens_details)
  const outputDetails = objectValue(usage.output_tokens_details) ?? objectValue(usage.completion_tokens_details)
  const cacheHit = tokenCount(usage.prompt_cache_hit_tokens) ?? tokenCount(inputDetails?.cached_tokens) ?? 0
  const cacheMiss = tokenCount(usage.prompt_cache_miss_tokens)
  const cacheWrite = tokenCount(inputDetails?.cache_write_tokens) ?? 0
  const reportedInput = tokenCount(usage.input_tokens) ?? tokenCount(usage.prompt_tokens)
  const reportedOutput = tokenCount(usage.output_tokens) ?? tokenCount(usage.completion_tokens)
  const reportedTotal = tokenCount(usage.total_tokens)
  if (reportedInput === undefined && reportedOutput === undefined && reportedTotal === undefined && cacheHit === 0 && cacheMiss === undefined && cacheWrite === 0) return undefined
  const input = reportedInput ?? cacheHit + (cacheMiss ?? 0) + cacheWrite
  const output = reportedOutput ?? Math.max(0, (reportedTotal ?? input) - input)
  const cachedInput = Math.min(input, cacheHit)
  const cacheWriteInput = Math.min(Math.max(0, input - cachedInput), cacheWrite)
  const reasoning = Math.min(output, tokenCount(outputDetails?.reasoning_tokens) ?? 0)
  return {
    inputTokens: input,
    cachedInputTokens: cachedInput,
    cacheWriteInputTokens: cacheWriteInput,
    outputTokens: output,
    reasoningTokens: reasoning,
    totalTokens: Math.max(input + output, reportedTotal ?? 0),
  }
}

export async function readAiTextResponse(
  response: Response,
  protocol: Exclude<AiProtocol, 'auto'>,
  onUpdate?: (text: string) => void,
  onReasoningUpdate?: (text: string) => void,
  onUsage?: (usage: AiTokenUsage) => void,
  onResponseHeaders?: (headers: Headers) => void,
): Promise<string> {
  onResponseHeaders?.(response.headers)
  if (!response.ok) {
    const detail = await response.text()
    throw new AiProviderHttpError(response.status, detail, response.headers.get('retry-after') ?? undefined)
  }
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!response.body || (contentType.includes('application/json') && !contentType.includes('ndjson'))) {
    const raw = await response.text()
    let payload: Record<string, unknown>
    try { payload = JSON.parse(raw) as Record<string, unknown> } catch { throw new Error('AI endpoint returned a non-streaming, non-JSON response') }
    const usage = extractAiTokenUsage(protocol, payload)
    if (usage) onUsage?.(usage)
    const reasoning = extractAiResponseReasoning(protocol, payload)
    if (reasoning) onReasoningUpdate?.(reasoning)
    const text = extractAiResponseText(protocol, payload)
    onUpdate?.(text)
    return text
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let text = ''
  let reasoning = ''
  let finalPayload: Record<string, unknown> | undefined
  let stopReason: string | undefined
  let usage: AiTokenUsage | undefined
  let sawReasoning = false
  const consume = (line: string): void => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('event:') || trimmed.startsWith(':')) return
    const data = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed
    if (!data || data === '[DONE]') return
    let payload: Record<string, unknown>
    try { payload = JSON.parse(data) as Record<string, unknown> } catch { return }
    const usageSnapshot = extractAiTokenUsage(protocol, payload)
    if (usageSnapshot) usage = mergeAiTokenUsageSnapshots(usage, usageSnapshot)
    const currentStopReason = extractAiStreamStopReason(protocol, payload)
    if (currentStopReason) stopReason = currentStopReason
    const reasoningDelta = extractAiStreamReasoningDelta(protocol, payload)
    if (reasoningDelta) {
      sawReasoning = true
      reasoning += reasoningDelta
      onReasoningUpdate?.(reasoning)
    }
    const delta = extractAiStreamDelta(protocol, payload)
    if (delta) {
      text += delta
      onUpdate?.(text)
    } else {
      finalPayload = payload
    }
  }
  while (true) {
    const { value, done } = await reader.read()
    pending += decoder.decode(value, { stream: !done })
    const lines = pending.split(/\r?\n/)
    pending = lines.pop() ?? ''
    for (const line of lines) consume(line)
    if (done) break
  }
  if (pending.trim()) consume(pending)
  if (usage) onUsage?.(usage)
  if (!text && finalPayload) {
    try {
      text = extractAiResponseText(protocol, finalPayload)
      onUpdate?.(text)
    } catch {
      // Streaming providers commonly end with a metadata-only chunk. Keep
      // the more useful stream-level error below instead of treating that
      // chunk as a non-streaming response.
    }
  }
  if (!text) {
    const stopHint = stopReason
      ? isMaxTokensStopReason(stopReason)
        ? ` (stop_reason=${stopReason}; combined reasoning/output token limit reached)`
        : ` (stop_reason=${stopReason})`
      : ''
    if (sawReasoning) throw new Error(`AI stream returned reasoning but no final message content${stopHint}`)
    throw new Error(`AI stream returned no message content${stopHint}`)
  }
  return text
}

function parseOpenAiModels(value: unknown): AiModelInfo[] {
  if (!value || typeof value !== 'object') return []
  const body = value as { data?: unknown; models?: unknown }
  const data = Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : []
  return data.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const model = item as Record<string, unknown>
    const id = typeof model.id === 'string' ? model.id : typeof model.model === 'string' ? model.model : typeof model.name === 'string' ? model.name : undefined
    if (!id) return []
    const architecture = model.architecture && typeof model.architecture === 'object' ? model.architecture as Record<string, unknown> : undefined
    const capabilities = Array.isArray(model.capabilities) ? model.capabilities.filter((value): value is string => typeof value === 'string') : undefined
    return [{
      id,
      name: typeof model.name === 'string' ? model.name : typeof model.display_name === 'string' ? model.display_name : id,
      provider: typeof model.owned_by === 'string' ? model.owned_by : undefined,
      contextLength: typeof model.context_length === 'number' ? model.context_length : undefined,
      inputModalities: Array.isArray(architecture?.input_modalities) ? architecture.input_modalities.filter((value): value is string => typeof value === 'string') : capabilities,
    }]
  })
}

function parseOllamaModels(value: unknown): AiModelInfo[] {
  if (!value || typeof value !== 'object') return []
  const models = (value as { models?: unknown }).models
  if (!Array.isArray(models)) return []
  return models.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const model = item as Record<string, unknown>
    const id = typeof model.model === 'string' ? model.model : typeof model.name === 'string' ? model.name : undefined
    if (!id) return []
    const details = model.details && typeof model.details === 'object' ? model.details as Record<string, unknown> : undefined
    return [{ id, name: id, provider: typeof details?.family === 'string' ? details.family : 'ollama' }]
  })
}

async function discoverAt(config: AiConnectionConfig, endpoint: string, protocol: Exclude<AiProtocol, 'auto'>, provider: AiProviderHint, parser: (value: unknown) => AiModelInfo[], options: AiProviderTransportOptions): Promise<AiModelDiscovery | null> {
  const headers = aiRequestHeaders(config, protocol)
  delete headers['content-type']
  const response = await sendAiProviderRequest({ endpoint, method: 'GET', headers }, options)
  if (!response.ok) return null
  let value: unknown
  try { value = await response.json() } catch { return null }
  const models = parser(value)
  return models.length > 0 ? { provider, protocol, models } : null
}

export async function discoverAiModels(config: AiConnectionConfig, options: AiProviderTransportOptions = {}): Promise<AiModelDiscovery> {
  const provider = aiProviderHint(config.baseUrl)
  const protocol = resolvedAiProtocol(config)
  const root = apiRoot(config.baseUrl, provider)
  const candidates: Array<() => Promise<AiModelDiscovery | null>> = []
  if (provider === 'ollama') {
    const nativeRoot = requiredBaseUrl(config.baseUrl)
    nativeRoot.pathname = nativeRoot.pathname.replace(/\/(?:api|v1)$/, '')
    candidates.push(() => discoverAt(config, appendPath(nativeRoot, 'api/tags'), 'ollama-native', 'ollama', parseOllamaModels, options))
  } else {
    const nativeRoot = requiredBaseUrl(config.baseUrl)
    nativeRoot.pathname = nativeRoot.pathname.replace(/\/v1$/, '')
    const endpoints = [...new Set(provider === 'llama.cpp'
      ? [appendPath(nativeRoot, 'models'), appendPath(root, 'models')]
      : [appendPath(root, 'models'), appendPath(nativeRoot, 'models')])]
    for (const endpoint of endpoints) candidates.push(() => discoverAt(config, endpoint, protocol, provider, parseOpenAiModels, options))
  }
  for (const candidate of candidates) {
    try {
      const result = await candidate()
      if (result) return result
    } catch {
      // Continue to the next compatible read-only discovery endpoint.
    }
  }
  throw new Error('No compatible model list was found at this URL')
}
