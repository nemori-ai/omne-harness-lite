// The model providers the release brings, as their official assets hold them. The catalog of each
// is added from the official profiles when the release reads it.

const OPENROUTER_BODY = {
  name: 'openrouter',
  endpoints: [
    {
      protocol: 'chat-completions',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      endMarker: '[DONE]',
      requestEncoding: 'gzip',
    },
    { protocol: 'messages', url: 'https://openrouter.ai/api/v1/messages', requestEncoding: 'gzip' },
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
    { protocol: 'videos', url: 'https://openrouter.ai/api/v1/videos', requestEncoding: 'gzip' },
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
}

// OpenAI reports no cost on a reply and answers no lookup of one: the prices its records list give the estimate.
const OPENAI_BODY = {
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
}

// fal.ai reports the units a job billed and no cost: its price list gives the estimate. Its products come from
// its own media hosts, and the media a request writes by address go first to its store, whose addresses are there too.
const FAL_BODY = {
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
  credentials: [
    {
      item: 'apiKey',
      title: 'fal.ai 的 API 密钥',
      description: '调用 fal.ai 上的生成模型时带的密钥：填你自己在 fal.ai 上建的那一把。',
      impact: '下一次生成请求起用新的密钥。',
      clear: '清除之后用部署层的密钥；部署层也没有时，生成请求带不上凭据，会失败。',
    },
  ],
}

// Jina reports the tokens it billed and no cost.
const JINA_BODY = {
  name: 'jina',
  endpoints: [
    { protocol: 'embeddings-jina', url: 'https://api.jina.ai/v1/embeddings' },
    { protocol: 'rerank-jina', url: 'https://api.jina.ai/v1/rerank' },
  ],
  accounting: { place: 'jina', costUnit: 'usd' },
  credentials: [
    {
      item: 'apiKey',
      title: 'Jina 的 API 密钥',
      description: '调用 Jina 的向量与重排模型时带的密钥：填你自己在 Jina 上建的那一把。',
      impact: '下一次向量或重排请求起用新的密钥。',
      clear: '清除之后用部署层的密钥；部署层也没有时，请求带不上凭据，会失败。',
    },
  ],
}

/** The base body of every provider the release brings, in the order the assets page shows them. */
export const RELEASE_PROVIDER_TEXTS: readonly string[] = [
  OPENROUTER_BODY,
  OPENAI_BODY,
  FAL_BODY,
  JINA_BODY,
].map(body => JSON.stringify(body))
