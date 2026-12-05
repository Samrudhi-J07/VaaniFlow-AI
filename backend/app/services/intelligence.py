"""Universal Voice Intelligence helpers: action cards, history-anchored follow-ups, and memory consent."""

import re
from typing import Optional

from app.models.schemas import (
    ActionCardPayload,
    ActionCardType,
    AnswerMode,
    ComparisonEntry,
    SearchSource,
)


_CARD_LABELS: dict[ActionCardType, str] = {
    "plan": "Action Plan",
    "checklist": "Interactive Checklist",
    "comparison": "Side-by-Side Comparison",
    "explanation": "Concept Breakdown",
    "summary": "Key Summary",
    "research": "Grounded Research Brief",
    "general": "Voice Brief",
}


def _strip_markdown(text: str) -> str:
    cleaned = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned)
    cleaned = re.sub(r"^[-•*]\s+", "", cleaned)
    cleaned = re.sub(r"^\d+[.)]\s+", "", cleaned)
    cleaned = re.sub(r"^[\u0966-\u096F]+[.)]\s+", "", cleaned)
    cleaned = re.sub(r"^#+\s+", "", cleaned)
    return " ".join(cleaned.split()).strip()


def _split_sentences(text: str) -> list[str]:
    parts = [
        _strip_markdown(p)
        for p in re.split(r"(?<=[.!?।])\s+|\n+", text)
        if _strip_markdown(p)
    ]
    return [p for p in parts if len(p) >= 8]


def detect_action_card_type(
    user_message: str,
    reply_text: str,
    used_web_search: bool = False,
    research_mode: bool = False,
    answer_mode: AnswerMode = "quick",
) -> ActionCardType:
    """Classify the interactive action card mode matching the turn intent and reply structure."""
    q = user_message.lower()
    raw_lines = [l.strip() for l in reply_text.splitlines() if l.strip()]
    numbered_or_bullet = [
        l for l in raw_lines if re.match(r"^(?:[-•*]|\d+[.)]|[\u0966-\u096F]+[.)])\s+", l)
    ]

    if re.search(
        r"\b(compare|comparison|vs\.?|versus|difference|better|pros\s+and\s+cons)\b|तुलना|फर्क|अंतर",
        q,
    ):
        return "comparison"
    if re.search(
        r"\b(checklist|todo|to-do|pack|shopping|verify|audit)\b|चेकलिस्ट|यादी",
        q,
    ):
        return "checklist"
    if re.search(
        r"\b(plan|roadmap|schedule|routine|workflow|steps?|guide|how\s+to)\b|योजना|नियोजन|पायऱ्या",
        q,
    ) or answer_mode == "step_by_step":
        return "plan" if "plan" in q or "roadmap" in q or "schedule" in q else "checklist"
    if re.search(
        r"\b(summarize|summary|tldr|tl;dr|recap|brief|key\s+points)\b|थोडक्यात|सारांश",
        q,
    ):
        return "summary"
    if research_mode or used_web_search:
        return "research"
    if re.search(
        r"\b(explain|what\s+is|why|how\s+does|meaning|define)\b|काय\s+आहे|समजावून|स्पष्ट|क्या\s+है",
        q,
    ) or answer_mode == "beginner":
        return "explanation"
    if len(numbered_or_bullet) >= 3:
        return "plan"
    return "summary" if len(_split_sentences(reply_text)) >= 3 else "general"


def build_action_card(
    card_type: ActionCardType,
    user_message: str,
    reply_text: str,
    sources: list[SearchSource],
) -> ActionCardPayload:
    """Build a structured action card strictly grounded in the real reply text and sources."""
    raw_lines = [l.strip() for l in reply_text.splitlines() if l.strip()]
    bullet_lines = [
        _strip_markdown(l)
        for l in raw_lines
        if re.match(r"^(?:[-•*]|\d+[.)]|[\u0966-\u096F]+[.)])\s+", l)
    ]
    sentences = _split_sentences(reply_text)
    summary = sentences[0] if sentences else _strip_markdown(reply_text)[:220]

    comparisons: list[ComparisonEntry] = []
    if card_type == "comparison":
        source_lines = bullet_lines or sentences
        for line in source_lines[:6]:
            if ":" in line:
                left, right = line.split(":", 1)
                if left.strip() and right.strip():
                    comparisons.append(
                        ComparisonEntry(label=left.strip()[:56], detail=right.strip()[:220])
                    )
                    continue
            comparisons.append(
                ComparisonEntry(
                    label=f"Key Point {len(comparisons) + 1}",
                    detail=line[:220],
                )
            )

    items: list[str] = []
    if card_type in ("plan", "checklist"):
        items = (bullet_lines or sentences)[:6]
    elif card_type in ("summary", "explanation", "research", "general"):
        items = (bullet_lines or sentences)[:5]
        if not items and sources:
            items = [f"{s.title}" for s in sources[:3]]

    clean_q = " ".join(user_message.strip().split())
    title_prefix = _CARD_LABELS.get(card_type, "Voice Brief")
    title = (
        f"{title_prefix}: {clean_q[:48]}{'...' if len(clean_q) > 48 else ''}"
        if clean_q
        else title_prefix
    )

    return ActionCardPayload(
        card_type=card_type,
        title=title,
        summary=summary[:240],
        items=items,
        comparisons=comparisons,
    )


_GENERIC_FOLLOWUP_QUERIES = re.compile(
    r"^(?:now\s+)?(?:give\s+me|tell\s+me|what\s+about|explain\s+more|simplify|examples?|applications?|benefits?|pros\s+and\s+cons|english\s+please|marathi\s+please|hindi\s+please|summarize|more\s+details?)\b",
    flags=re.IGNORECASE,
)


def _extract_topic_from_history(
    user_message: str, history: list[dict[str, str]]
) -> str:
    """Resolve the active topic subject using conversation history when the latest query is a follow-up."""
    candidates: list[str] = [user_message]
    for msg in reversed(history):
        if msg.get("role") == "user" and msg.get("content"):
            candidates.append(msg["content"])

    chosen = user_message.strip()
    for cand in candidates:
        cleaned = " ".join(cand.strip().split())
        if not cleaned:
            continue
        # Skip pure language switch commands
        if re.match(
            r"^(?:in\s+)?(?:english|hindi|marathi)(?:\s+please)?[.!?]*$",
            cleaned,
            flags=re.IGNORECASE,
        ):
            continue
        # If latest turn is pronoun-heavy / short follow-up, prefer an earlier topical turn
        if cand == user_message and (
            len(cleaned.split()) <= 4 or _GENERIC_FOLLOWUP_QUERIES.match(cleaned)
        ):
            if re.search(r"\b(?:it|this|that|they|these|applications?|examples?)\b|त्याचे|त्याबद्दल|इसके", cleaned, flags=re.IGNORECASE):
                continue
        chosen = cleaned
        break

    # Strip common question scaffolding to leave a concise topic phrase
    topic = re.sub(
        r"^(?:can\s+you\s+|could\s+you\s+|please\s+|explain\s+|what\s+is\s+|what\s+are\s+|tell\s+me\s+about\s+|how\s+(?:does|to)\s+|compare\s+|create\s+(?:a\s+)?(?:plan|checklist)\s+(?:for|on)\s+)",
        "",
        chosen,
        flags=re.IGNORECASE,
    )
    topic = re.sub(r"\s+(?:in\s+(?:marathi|hindi|english)|please)[.!?]*$", "", topic, flags=re.IGNORECASE)
    topic = topic.strip(" .?!।\"'")
    if len(topic) > 46:
        topic = topic[:46].rsplit(" ", 1)[0].strip()
    return topic or "this topic"


def build_history_followups(
    user_message: str,
    history: list[dict[str, str]],
    language: str,
    card_type: ActionCardType,
    sources: list[SearchSource],
) -> list[str]:
    """Generate 4 context-aware follow-up questions anchored in actual conversation history."""
    topic = _extract_topic_from_history(user_message, history)

    if language == "mr":
        suggestions = [
            f"{topic} चे ३ प्रत्यक्ष व्यावहारिक उपयोग सांगा",
            f"{topic} सोप्या उदाहरणांसह समजावून सांगा",
            f"{topic} साठी ५-पायऱ्यांची कृती योजना तयार करा",
            "याच विषयावर ताज्या वेब स्रोतांसह माहिती शोधा"
            if not sources
            else f"{topic} मधील मुख्य आव्हाने आणि फायदे यांची तुलना करा",
        ]
        return suggestions

    if language == "hi":
        suggestions = [
            f"{topic} के 3 वास्तविक जीवन के उदाहरण बताएं",
            f"{topic} को शुरुआती स्तर पर सरल भाषा में समझाएं",
            f"{topic} के लिए एक 5-चरणीय कार्य योजना बनाएं",
            "इसी विषय पर ताज़ा वेब स्रोतों के साथ जांच करें"
            if not sources
            else f"{topic} के मुख्य लाभ और सीमाओं की तुलना करें",
        ]
        return suggestions

    if card_type == "comparison":
        return [
            f"Which option is better for beginners in {topic}?",
            f"Create a decision checklist based on {topic}",
            f"Give 3 real-world examples of {topic}",
            f"Summarize the key trade-offs of {topic} in 2 sentences",
        ]
    if card_type in ("plan", "checklist"):
        return [
            f"Simplify the first step of {topic} for a beginner",
            f"What mistakes should I avoid in {topic}?",
            f"Give real-world examples for {topic}",
            f"Explain {topic} in Marathi.",
        ]
    if sources:
        return [
            f"Compare the key perspectives on {topic}",
            f"What are the practical next steps for {topic}?",
            f"Summarize {topic} for a quick voice recap",
            f"Give 3 concrete takeaways about {topic}",
        ]
    return [
        f"Give 3 real-world applications of {topic}",
        f"Explain {topic} step-by-step for beginners",
        f"Compare alternatives or approaches to {topic}",
        f"Search the latest web updates on {topic}",
    ]


_MEMORY_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"(?:^|\b)(?:please\s+)?remember\s+(?:that\s+)?(.{4,160})$", re.IGNORECASE),
    re.compile(r"^(?:note\s+that|save\s+that)\s+(.{4,160})$", re.IGNORECASE),
    re.compile(r"^(?:my\s+name\s+is\s+[A-Za-z][A-Za-z\s]{1,40})$", re.IGNORECASE),
    re.compile(r"^(?:i\s+(?:always\s+)?prefer\s+.{4,120}|i\s+am\s+(?:a|an)\s+.{3,100}|i'm\s+learning\s+.{3,100})$", re.IGNORECASE),
    re.compile(r"(?:हे\s+लक्षात\s+ठेव|माझं\s+नाव\s+.{2,60}|मेरा\s+नाम\s+.{2,60}|यह\s+याद\s+रखना)", re.IGNORECASE),
]


def extract_memory_candidate(
    user_message: str, existing_contents: list[str]
) -> Optional[str]:
    """Extract an optional user-approved memory candidate without saving automatically."""
    text = " ".join(user_message.strip().split())
    if not text or len(text) > 200:
        return None

    candidate: Optional[str] = None
    for pat in _MEMORY_PATTERNS:
        m = pat.search(text)
        if m:
            if m.lastindex and m.group(1):
                candidate = m.group(1).strip(" .!?।")
            else:
                candidate = m.group(0).strip(" .!?।")
            break

    if not candidate or len(candidate) < 4:
        return None

    # Ignore pure language switches that already have dedicated controls
    if re.match(r"^(?:english|hindi|marathi)$", candidate, flags=re.IGNORECASE):
        return None

    lowered = candidate.lower()
    if any(lowered == item.lower() for item in existing_contents):
        return None
    return candidate[:200]
