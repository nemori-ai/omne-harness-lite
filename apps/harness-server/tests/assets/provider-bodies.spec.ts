import { describe, expect, it } from 'vitest'
import { providerRoutes, releaseProvider } from '../../src/assets/model-providers.ts'

const bodyOf = (name: string) => {
  const { models: _catalog, ...body } = releaseProvider(name)?.body ?? {}
  return body
}

describe('the provider bodies of the release', () => {
  it('OpenRouter: its streaming, decisions and images endpoints, an accounting that looks a cost up, and the one apiKey item', () => {
    expect(bodyOf('openrouter')).toEqual({
      name: 'openrouter',
      endpoints: [
        {
          protocol: 'chat-completions',
          url: 'https://openrouter.ai/api/v1/chat/completions',
          endMarker: '[DONE]',
          requestEncoding: 'gzip',
        },
        {
          protocol: 'messages',
          url: 'https://openrouter.ai/api/v1/messages',
          requestEncoding: 'gzip',
        },
        {
          protocol: 'responses',
          url: 'https://openrouter.ai/api/v1/responses',
          endMarker: '[DONE]',
          requestEncoding: 'gzip',
        },
        { protocol: 'decisions', url: 'https://openrouter.ai/api/alpha/decisions' },
        {
          protocol: 'images',
          url: 'https://openrouter.ai/api/v1/images',
          endMarker: '[DONE]',
          requestEncoding: 'gzip',
        },
        {
          protocol: 'videos',
          url: 'https://openrouter.ai/api/v1/videos',
          requestEncoding: 'gzip',
        },
        { protocol: 'speech', url: 'https://openrouter.ai/api/v1/audio/speech' },
        { protocol: 'transcriptions', url: 'https://openrouter.ai/api/v1/audio/transcriptions' },
        { protocol: 'embeddings', url: 'https://openrouter.ai/api/v1/embeddings' },
        { protocol: 'rerank', url: 'https://openrouter.ai/api/v1/rerank' },
        {
          protocol: 'completions-media',
          url: 'https://openrouter.ai/api/v1/chat/completions',
          endMarker: '[DONE]',
          requestEncoding: 'gzip',
        },
      ],
      accounting: {
        place: 'openrouter',
        costUnit: 'openrouter-credit',
        generation: { requestHeader: 'x-generation-id', path: '/api/v1/generation' },
      },
      batches: {
        url: 'https://openrouter.ai/api/v1/batches',
        paths: [
          { protocol: 'chat-completions', path: '/v1/chat/completions' },
          { protocol: 'messages', path: '/v1/messages' },
          { protocol: 'responses', path: '/v1/responses' },
        ],
        cancels: true,
      },
      credentials: [
        {
          item: 'apiKey',
          title: 'OpenRouter 的 API 密钥',
          description: '调用 OpenRouter 上的模型时带的密钥：填你自己在 OpenRouter 上建的那一把。',
          impact: '下一次模型请求起用新的密钥。',
          clear: '清除之后用部署层的密钥；部署层也没有时，模型请求带不上凭据，会失败。',
        },
      ],
    })
  })

  it('OpenAI: its Responses, decisions, live sessions and direct live sessions endpoints without an end marker, an accounting with no lookup, and the one apiKey item', () => {
    expect(bodyOf('openai')).toEqual({
      name: 'openai',
      endpoints: [
        { protocol: 'responses', url: 'https://api.openai.com/v1/responses' },
        { protocol: 'decisions-v1', url: 'https://api.openai.com/v1/decisions' },
        { protocol: 'live-sessions', url: 'wss://api.openai.com/v1/live/sessions' },
        { protocol: 'live-sessions-direct', url: 'https://api.openai.com/v1/live/sessions' },
      ],
      accounting: { place: 'openai', costUnit: 'usd' },
      batches: {
        url: 'https://api.openai.com/v1/batches',
        files: 'https://api.openai.com/v1/files',
        paths: [{ protocol: 'responses', path: '/v1/responses' }],
        cancels: true,
        priceRatio: '0.5',
      },
      credentials: [
        {
          item: 'apiKey',
          title: 'OpenAI 的 API 密钥',
          description: '直连 OpenAI 的模型时带的密钥：填你自己在 OpenAI 平台上建的那一把。',
          impact: '下一次模型请求起用新的密钥。',
          clear: '清除之后用部署层的密钥；部署层也没有时，模型请求带不上凭据，会失败。',
        },
      ],
    })
  })

  it('Jina: its two endpoints, an accounting that states no cost, and the one apiKey item', () => {
    expect(bodyOf('jina')).toMatchObject({
      endpoints: [
        { protocol: 'embeddings-jina', url: 'https://api.jina.ai/v1/embeddings' },
        { protocol: 'rerank-jina', url: 'https://api.jina.ai/v1/rerank' },
      ],
      accounting: { place: 'jina', costUnit: 'usd' },
      credentials: [{ item: 'apiKey' }],
    })
  })

  it('fal.ai: its queue endpoint, the Key header, its media hosts, and the store its media go to first', () => {
    expect(bodyOf('fal')).toEqual({
      name: 'fal',
      endpoints: [{ protocol: 'queue', url: 'https://queue.fal.run' }],
      accounting: {
        place: 'fal',
        costUnit: 'usd',
        prices: { url: 'https://api.fal.ai/v1/models/pricing', query: 'endpoint_id' },
      },
      auth: 'key',
      productHosts: ['fal.media'],
      uploads: {
        url: 'https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3',
        hosts: ['fal.media'],
        lifetime: { header: 'x-fal-object-lifecycle', field: 'expiration_duration_seconds' },
      },
      credentials: [expect.objectContaining({ item: 'apiKey' })],
    })
    expect(bodyOf('openrouter')).not.toHaveProperty('uploads')
    expect(bodyOf('openai')).not.toHaveProperty('uploads')
  })

  it('routes the store as declared, and on the origin of an operator address with its own path', () => {
    const store = (routes: ReturnType<typeof providerRoutes>) => routes['fal']?.uploads?.url
    expect(store(providerRoutes({}))).toBe(
      'https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3',
    )
    expect(store(providerRoutes({ fal: 'https://127.0.0.1:8443/fal/queue' }))).toBe(
      'https://127.0.0.1:8443/storage/upload/initiate?storage_type=fal-cdn-v3',
    )
    expect(providerRoutes({})['openrouter']).not.toHaveProperty('uploads')
  })

  it('routes the batches of the gateway as declared, and on the origin of an operator address with their own path', () => {
    const batches = (routes: ReturnType<typeof providerRoutes>) => routes['openrouter']?.batches
    expect(batches(providerRoutes({}))).toEqual({
      url: 'https://openrouter.ai/api/v1/batches',
      paths: {
        'chat-completions': '/v1/chat/completions',
        messages: '/v1/messages',
        responses: '/v1/responses',
      },
      cancels: true,
    })
    expect(batches(providerRoutes({ openrouter: 'https://127.0.0.1:8443/v1/chat' }))?.url).toBe(
      'https://127.0.0.1:8443/api/v1/batches',
    )
    expect(providerRoutes({ openai: 'https://127.0.0.1:8443/v1' })['openai']?.batches).toEqual({
      url: 'https://127.0.0.1:8443/v1/batches',
      files: 'https://127.0.0.1:8443/v1/files',
      paths: { responses: '/v1/responses' },
      cancels: true,
      priceRatio: '0.5',
    })
    expect(providerRoutes({})['fal']).not.toHaveProperty('batches')
  })

  // What an endpoint takes is known of the address it was measured at; an operator address is
  // another server, so its requests go uncompressed.
  it('routes gzip to the declared address only, and not to an operator address in its place', () => {
    const chat = (routes: ReturnType<typeof providerRoutes>) =>
      routes['openrouter']?.endpoints['chat-completions']
    expect(chat(providerRoutes({}))?.requestEncoding).toBe('gzip')
    expect(providerRoutes({})['openrouter']?.endpoints.decisions).not.toHaveProperty(
      'requestEncoding',
    )
    expect(
      chat(providerRoutes({ openrouter: 'https://127.0.0.1:8443/v1/chat' })),
    ).not.toHaveProperty('requestEncoding')
  })
})
