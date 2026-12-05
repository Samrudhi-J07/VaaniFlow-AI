/**
 * Client-side real-time multilingual language detector for live transcript streaming.
 * Matches Devanagari script ranges and Marathi/Hindi/Hinglish/Minglish lexical markers.
 */

export interface LiveLanguageDetection {
  code: "en" | "hi" | "mr" | "mixed" | "auto";
  label: string;
  nativeLabel: string;
  confidence: number;
}

const MARATHI_REGEX =
  /\b(aahe|aahet|nahi|tumhi|majha|majhi|kay|kasa|kashi|kase|mhanje|aapan|nakki|krupa|dhanyavad|shika|marathi|pune|mumbai|lonavala)\b|[\u0933\u093d\u0945]|(आहे|आहेत|नाही|तुम्ही|माझा|माझी|माझे|काय|कसा|कशी|कसे|म्हणजे|आपण|नक्की|धन्यवाद|मराठी)/i;

const HINDI_REGEX =
  /\b(hai|hain|nahi|kya|kaise|kaisi|mera|meri|mere|aap|tum|hum|samjhao|batao|kyu|kyunki|hindi|hinglish)\b|(है|हैं|नहीं|क्या|कैसे|कैसी|मेरा|मेरी|मेरे|आप|तुम|हम|बताओ|समझाओ|क्योंकि|हिन्दी|हिंदी)/i;

export function detectLiveLanguage(
  text: string,
  hint: "auto" | "en" | "hi" | "mr" = "auto"
): LiveLanguageDetection {
  const trimmed = text.trim();
  if (!trimmed) {
    if (hint === "mr") {
      return { code: "mr", label: "Marathi", nativeLabel: "मराठी", confidence: 0.9 };
    }
    if (hint === "hi") {
      return { code: "hi", label: "Hindi", nativeLabel: "हिन्दी", confidence: 0.9 };
    }
    if (hint === "en") {
      return { code: "en", label: "English", nativeLabel: "English", confidence: 0.9 };
    }
    return {
      code: "auto",
      label: "Detecting",
      nativeLabel: "Auto Detect",
      confidence: 0,
    };
  }

  const devanagariMatches = trimmed.match(/[\u0900-\u097F]/g) ?? [];
  const latinMatches = trimmed.match(/[A-Za-z]/g) ?? [];
  const hasDevanagari = devanagariMatches.length > 0;
  const hasLatin = latinMatches.length > 0;
  const isMarathi = MARATHI_REGEX.test(trimmed);
  const isHindi = HINDI_REGEX.test(trimmed);

  if (hasDevanagari && hasLatin && devanagariMatches.length >= 2 && latinMatches.length >= 3) {
    return {
      code: "mixed",
      label: isMarathi ? "Mixed (EN/MR)" : "Mixed (EN/HI)",
      nativeLabel: isMarathi ? "English · मराठी" : "English · हिन्दी",
      confidence: 0.86,
    };
  }

  if (hasDevanagari) {
    if (isMarathi || hint === "mr") {
      return {
        code: "mr",
        label: "Marathi",
        nativeLabel: "मराठी",
        confidence: isMarathi ? 0.94 : 0.85,
      };
    }
    return {
      code: "hi",
      label: "Hindi",
      nativeLabel: "हिन्दी",
      confidence: isHindi ? 0.94 : 0.84,
    };
  }

  if (isMarathi) {
    return {
      code: "mixed",
      label: "Minglish (MR)",
      nativeLabel: "मराठी · English",
      confidence: 0.8,
    };
  }

  if (isHindi) {
    return {
      code: "mixed",
      label: "Hinglish (HI)",
      nativeLabel: "हिन्दी · English",
      confidence: 0.82,
    };
  }

  if (hasLatin) {
    return {
      code: "en",
      label: "English",
      nativeLabel: "English",
      confidence: trimmed.split(/\s+/).length >= 3 ? 0.95 : 0.86,
    };
  }

  return {
    code: hint,
    label: hint === "mr" ? "Marathi" : hint === "hi" ? "Hindi" : "Auto",
    nativeLabel: hint === "mr" ? "मराठी" : hint === "hi" ? "हिन्दी" : "Auto Detect",
    confidence: 0.7,
  };
}

export function formatLanguageDisplay(code: string): string {
  const norm = (code || "auto").toLowerCase();
  if (norm === "mr" || norm === "marathi") return "मराठी (Marathi)";
  if (norm === "hi" || norm === "hindi") return "हिन्दी (Hindi)";
  if (norm === "en" || norm === "english") return "English";
  if (norm === "mixed") return "Code-Switched (Mixed)";
  return "Auto Detect";
}
