import type { SearchSource, UIMessage } from "../types/chat";

export type ActionMode = "empty" | "web_search" | "comparison" | "plan" | "general";

export interface ComparisonItem {
  label: string;
  detail: string;
}

export interface IntelligenceData {
  mode: ActionMode;
  query: string;
  insights: string[];
  comparisonItems: ComparisonItem[];
  checklistSteps: string[];
  sources: SearchSource[];
  videoSources: SearchSource[];
  searchQuery?: string | null;
  followUps: Array<{ label: string; prompt: string }>;
}

function stripMarkdown(line: string): string {
  return line
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^[-•*]\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .replace(/^[\u0966-\u096F]+[.)]\s+/, "")
    .replace(/^#+\s+/, "")
    .trim();
}

function isVideoUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host.includes("youtube.com") ||
      host.includes("youtu.be") ||
      host.includes("vimeo.com")
    );
  } catch {
    return false;
  }
}

export function buildContextualFollowUps(
  language: string,
  mode: ActionMode
): Array<{ label: string; prompt: string }> {
  const translateTarget =
    language === "mr"
      ? { label: "Translate (EN)", prompt: "English please." }
      : language === "hi"
        ? { label: "Translate (MR)", prompt: "मराठीत सांगा." }
        : { label: "Translate (MR)", prompt: "Explain this in Marathi." };

  return [
    { label: "Explain more", prompt: "Explain this in greater depth while keeping it clear." },
    { label: "Simplify", prompt: "Simplify that explanation using everyday language." },
    { label: "Give examples", prompt: "Give 3 concrete real-world examples of this." },
    translateTarget,
    { label: "Summarize", prompt: "Summarize the key takeaway in 2 concise sentences." },
    {
      label: "Create checklist",
      prompt: "Create an actionable step-by-step checklist based on this.",
    },
    {
      label: mode === "comparison" ? "Pros & Cons" : "Compare",
      prompt: "Compare the main options or approaches for this in bullet points.",
    },
    {
      label: "Search sources",
      prompt: "Search the live web for the latest updates and verified sources on this topic.",
    },
  ];
}

export function analyzeMessageContent(
  reply: string,
  userQuery: string,
  sources: SearchSource[] = [],
  language = "en",
  searchQuery?: string | null
): IntelligenceData {
  const qLower = userQuery.toLowerCase();
  const videoSources = sources.filter((s) => isVideoUrl(s.url));
  const webSources = sources.filter((s) => !isVideoUrl(s.url));

  const rawLines = reply
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const bulletLines = rawLines.filter((l) =>
    /^([-•*]|\d+[.)]|[\u0966-\u096F]+[.)])\s+/.test(l)
  );

  const isComparison =
    /\b(compare|comparison|vs\.?|versus|difference|better|pros\s+and\s+cons)\b|तुलना|फर्क|अंतर/i.test(
      qLower
    );
  const isPlan =
    /\b(plan|checklist|steps|roadmap|itinerary|schedule|how\s+to|guide)\b|नियोजन|यादी|योजना|कसे\s+करावे|कैसे\s+करें/i.test(
      qLower
    );

  let mode: ActionMode = "general";
  if (sources.length > 0) {
    mode = "web_search";
  } else if (isComparison) {
    mode = "comparison";
  } else if (isPlan) {
    mode = "plan";
  }

  const comparisonItems: ComparisonItem[] = [];
  if (isComparison && bulletLines.length >= 2) {
    for (const line of bulletLines.slice(0, 6)) {
      const cleaned = stripMarkdown(line);
      const colonIdx = cleaned.indexOf(":");
      if (colonIdx > 1 && colonIdx < 48) {
        comparisonItems.push({
          label: cleaned.slice(0, colonIdx).trim(),
          detail: cleaned.slice(colonIdx + 1).trim(),
        });
      } else {
        comparisonItems.push({ label: "Comparison Point", detail: cleaned });
      }
    }
  }

  const checklistSteps: string[] = [];
  if (isPlan) {
    const sourceLines = bulletLines.length > 0 ? bulletLines : rawLines;
    for (const line of sourceLines.slice(0, 7)) {
      const cleaned = stripMarkdown(line);
      if (cleaned.length >= 8) checklistSteps.push(cleaned);
    }
  }

  let insights: string[] = [];
  if (bulletLines.length >= 2) {
    insights = bulletLines.slice(0, 4).map(stripMarkdown).filter(Boolean);
  } else {
    const sentences = reply
      .split(/(?<=[.!?।])\s+/)
      .map(stripMarkdown)
      .filter((s) => s.length > 15);
    insights = sentences.slice(0, 3);
  }

  return {
    mode,
    query: userQuery,
    insights,
    comparisonItems,
    checklistSteps,
    sources: webSources,
    videoSources,
    searchQuery,
    followUps: buildContextualFollowUps(language, mode),
  };
}

export function extractIntelligence(
  messages: UIMessage[],
  preferredLanguage: string
): IntelligenceData {
  const assistantMessages = messages.filter(
    (m) => m.role === "assistant" && !m.isClarification && m.content.trim().length > 0
  );
  const latestAssistant = assistantMessages[assistantMessages.length - 1];

  if (!latestAssistant) {
    return {
      mode: "empty",
      query: "",
      insights: [],
      comparisonItems: [],
      checklistSteps: [],
      sources: [],
      videoSources: [],
      followUps: [],
    };
  }

  const latestIdx = messages.findIndex((m) => m.id === latestAssistant.id);
  const matchingUser = [...messages.slice(0, latestIdx)]
    .reverse()
    .find((m) => m.role === "user");

  return analyzeMessageContent(
    latestAssistant.content,
    matchingUser?.content ?? "",
    latestAssistant.sources ?? [],
    latestAssistant.language || preferredLanguage,
    latestAssistant.searchQuery
  );
}
