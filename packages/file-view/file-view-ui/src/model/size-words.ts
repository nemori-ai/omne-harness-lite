export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  const [unit, size] =
    bytes < 1024 ** 2 ? ['KB', 1024] : bytes < 1024 ** 3 ? ['MB', 1024 ** 2] : ['GB', 1024 ** 3]
  return `${(bytes / size).toFixed(1)} ${unit}`
}
