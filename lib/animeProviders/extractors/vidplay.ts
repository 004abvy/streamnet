import { fetchWithTimeout } from "../utils";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";

export function canExtractVidplay(url: string): boolean {
  return /play\.echovideo\.ru\/embed-[01]\//i.test(String(url));
}

export async function extractVidplay(
  embedUrl: string,
  { userAgent = DEFAULT_USER_AGENT }: { userAgent?: string } = {}
): Promise<string[]> {
  const url = new URL(String(embedUrl));
  const match = url.pathname.match(/^\/(embed-[01])\/([^/]+)$/i);
  const type = match?.[1];
  const id = match?.[2];
  if (!type || !id) throw new Error(`Cannot extract Vidplay id from ${embedUrl}`);

  const endpoint = new URL(`/${type}/getSources`, url.origin);
  endpoint.searchParams.set("id", id);

  const response = await fetchWithTimeout(
    endpoint,
    {
      headers: {
        "User-Agent": userAgent,
        Referer: embedUrl,
        "X-Requested-With": "XMLHttpRequest",
      },
    },
    7000
  );
  if (!response.ok) throw new Error(`Vidplay sources HTTP ${response.status}`);

  const data = await response.json();
  const sources = Array.isArray(data?.sources)
    ? data.sources
        .map((item: any) => (typeof item === "string" ? item : item?.file ?? item?.url))
        .filter((v: unknown): v is string => typeof v === "string" && v.length > 0)
    : typeof data?.sources === "string"
      ? [data.sources]
      : [];

  if (!sources.length) throw new Error("Vidplay response has no sources");
  return sources;
}
