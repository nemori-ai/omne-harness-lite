/** Finding by meaning, for whoever turns it on: the model, and how little of the machine it may take. */
export const LOCAL_HISTORY_MEANING = {
  model: {
    name: 'blink-multilingual-64M-int8-6221f95907',
    // The second answers where the first cannot be reached.
    from: ['https://huggingface.co', 'https://hf-mirror.com'].map(
      at =>
        `${at}/minishlab/blink-multilingual-64M-int8/resolve/6221f95907a4522e78e9e7663ec65bf86edcffa7/`,
    ),
    files: [
      {
        name: 'model.safetensors',
        bytes: 64_000_088,
        sha256: '728507cfe6788644c6186c18d883c3804468cd14fa317d938a596c12b34df88d',
      },
      {
        name: 'tokenizer.json',
        bytes: 11_647_800,
        sha256: 'ef35c27d219591f17dede1e0c14f4c5b9ccf5240faad4b1bb24bcbf51470b97d',
      },
    ],
  },
  pieces: { characters: 1000, most: 60 },
  pace: { stretchMs: 40, restTimes: 3 },
  answerWithinMs: 1500,
  idleMs: 30_000,
  settleMs: 5000,
  retryMs: 600_000,
  quietMs: 60_000,
}
