/** A value typed into a field: plain text, or a token that stands for a secret the tool never sees. */
export type FillValue =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'secret'; readonly reference: string }
