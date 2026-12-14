import { canExtractByse, extractByse } from "./byse";
import { canExtractDataSv, extractDataSv } from "./datasv";
import { canExtractMegaPlay, extractMegaPlay } from "./megaplay";
import { canExtractNova, extractNova } from "./nova";
import { canExtractVidplay, extractVidplay } from "./vidplay";
import { canExtractVidmoly, extractVidmoly } from "./vidmoly";

export interface VideoExtractor {
  name: string;
  canExtract: (url: string) => boolean;
  extract: (
    url: string,
    opts?: { userAgent?: string; referer?: string }
  ) => Promise<(string | { url: string; type: "hls" | "mp4"; quality?: string })[]>;
}

export const videoExtractors: VideoExtractor[] = [
  { name: "byse", canExtract: canExtractByse, extract: extractByse },
  { name: "datasv", canExtract: canExtractDataSv, extract: extractDataSv },
  { name: "megaplay", canExtract: canExtractMegaPlay, extract: extractMegaPlay },
  { name: "nova", canExtract: canExtractNova, extract: extractNova },
  { name: "vidplay", canExtract: canExtractVidplay, extract: extractVidplay },
  { name: "vidmoly", canExtract: canExtractVidmoly, extract: extractVidmoly },
];

export function findVideoExtractor(url: string): VideoExtractor | null {
  return videoExtractors.find((extractor) => extractor.canExtract(url)) ?? null;
}
