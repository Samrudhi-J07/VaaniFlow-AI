"""Unit tests for prompt helpers and multilingual language detection."""

from app.services.prompts import (
    clean_text_for_tts,
    detect_response_language,
    get_clarification_message,
)


def test_detect_marathi_vs_hindi_devanagari() -> None:
    marathi = "पुण्यामध्ये आज हवामान कसं आहे? मला कृपया सांगा."
    hindi = "आज दिल्ली में मौसम कैसा है? कृपया मुझे बताइए।"

    assert detect_response_language(marathi, "auto") == "mr"
    assert detect_response_language(hindi, "auto") == "hi"


def test_preferred_language_overrides_auto_detection() -> None:
    english_text = "Photosynthesis converts sunlight into chemical energy."
    assert detect_response_language(english_text, "mr") == "mr"
    assert detect_response_language(english_text, "hi") == "hi"


def test_clean_text_for_tts_removes_markdown_and_urls() -> None:
    raw = "**Breaking:** Check [BBC](https://bbc.com/news) for `updates`!"
    cleaned = clean_text_for_tts(raw)
    assert "https://" not in cleaned
    assert "**" not in cleaned
    assert cleaned == "Breaking: Check BBC for updates!"


def test_clarification_message_multilingual() -> None:
    msg_mr, lang_mr = get_clarification_message("mr")
    msg_hi, lang_hi = get_clarification_message("hi")
    msg_en, lang_en = get_clarification_message("auto", "en")

    assert lang_mr == "mr" and "आवाज" in msg_mr
    assert lang_hi == "hi" and "आवाज़" in msg_hi
    assert lang_en == "en" and "repeat" in msg_en.lower()
