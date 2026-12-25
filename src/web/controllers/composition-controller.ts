import { aiRequestEndpoint, aiRequestHeaders, applyAiStreamUsageParameters, readAiTextResponse, resolvedAiProtocol, sendAiProviderRequest } from '../../domain/ai/providers.ts'
import { FullCompositionWorkflow, type FullCompositionStage, type FullCompositionStreamUpdate } from '../../domain/ai/full-composition.ts'
import { aiRepairRetryCount, applyOwtAiReasoningParameters, buildOwtAiMessages, type OwtAiConfig, type OwtAiTransportOptions } from '../../domain/ai/owt-ai.ts'


export function createFullCompositionWorkflow(
  connection: OwtAiConfig | (() => OwtAiConfig),
  options: OwtAiTransportOptions,
  onStage: (stage: FullCompositionStage) => void,
  onStream: (update: FullCompositionStreamUpdate) => void,
): FullCompositionWorkflow {
  const { baseUrl, autoRepair, retryCount, promptTemplates } = typeof connection === 'function' ? connection() : connection
  return new FullCompositionWorkflow(async (phase, prompt, signal, onUpdate, onReasoningUpdate) => {
    const config = typeof connection === 'function' ? connection() : connection
    if (config.baseUrl !== baseUrl) throw new Error('Restore the original composition endpoint to resume')
    const protocol = resolvedAiProtocol(config)
    const systemContent = phase === 'plan'
      ? 'Return the requested plain-text PLAN 0.1 format only. Never return JSON or Markdown.'
      : String(buildOwtAiMessages({ task: 'prompt', instruction: prompt, currentOwt: '' }, config)[0]!.content)
    const messages = [
      { role: 'system', content: systemContent },
      { role: 'user', content: prompt },
    ]
    let body: Record<string, unknown> = { model: config.model, messages, temperature: config.temperature ?? 0.35, max_tokens: config.maxTokens ?? 4096, stream: true }
    if (protocol === 'openai-responses') body = { model: config.model, instructions: messages[0]!.content, input: [messages[1]], temperature: config.temperature ?? 0.35, max_output_tokens: config.maxTokens ?? 4096, stream: true }
    else if (protocol === 'openai-completions') body = { model: config.model, prompt: `${messages[0]!.content}\n\n${prompt}`, temperature: config.temperature ?? 0.35, max_tokens: config.maxTokens ?? 4096, stream: true }
    else if (protocol === 'anthropic-messages') body = { model: config.model, system: messages[0]!.content, messages: [messages[1]], temperature: config.temperature ?? 0.35, max_tokens: config.maxTokens ?? 4096, stream: true }
    else if (protocol === 'ollama-native') body = { model: config.model, messages, options: { temperature: config.temperature ?? 0.35, num_predict: config.maxTokens ?? 4096 }, stream: true }
    body = applyOwtAiReasoningParameters(body, config, protocol)
    body = applyAiStreamUsageParameters(body, config, protocol)
    const read = async (bodyToSend: Record<string, unknown>): Promise<string> => {
      const signals = [AbortSignal.timeout(180_000)]
      if (signal) signals.push(signal)
      if (options.signal) signals.push(options.signal)
      const response = await sendAiProviderRequest({
        endpoint: aiRequestEndpoint(config), headers: aiRequestHeaders(config, protocol), body: bodyToSend,
      }, { ...options, signal: AbortSignal.any(signals) })
      try {
        return await readAiTextResponse(response, protocol, onUpdate, onReasoningUpdate, options.onUsage, options.onResponseHeaders)
      } catch (error) {
        throw options.mapError?.(error) ?? error
      }
    }
    return read(body)
  }, onStage, onStream, aiRepairRetryCount({ autoRepair, retryCount }), promptTemplates)
}
