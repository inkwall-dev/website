// Minutes to read a Markdown post at about 220 words a minute, without
// its code blocks, which are skimmed more than read.
export function readingTime(markdown: string | undefined): number {
  const prose = (markdown ?? '').replace(/^```[\s\S]*?^```/gm, ' ');
  const words = prose.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}
