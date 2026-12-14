import { fetchWithTimeout } from "../utils";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";

export function canExtractVidmoly(url: string): boolean {
  return /vidmoly\.(net|biz|to)/i.test(String(url));
}

export async function extractVidmoly(
  embedUrl: string,
  { userAgent = DEFAULT_USER_AGENT, referer }: { userAgent?: string; referer?: string } = {}
): Promise<string[]> {
  const url = String(embedUrl).startsWith("//") ? `https:${embedUrl}` : String(embedUrl);
  const response = await fetchWithTimeout(
    url,
    {
      headers: { "User-Agent": userAgent, Referer: referer ?? "https://animenosub.to/" },
      redirect: "follow",
    },
    7000
  );
  if (!response.ok) throw new Error(`Vidmoly fetch HTTP ${response.status}`);

  const html = await response.text();
  const match = html.match(/sources:\s*\[\s*\{\s*file:\s*['"]([^'"]+\.m3u8[^'"]*)['"]/);
  if (!match) throw new Error("Vidmoly m3u8 not found in embed HTML");
  return [match[1]];
}
