import { useCallback, useState } from "react";
import {
  deleteConversation as apiDeleteConversation,
  getConversation as apiGetConversation,
  listConversations as apiListConversations,
} from "../services/api";
import type { ConversationSummary, PreferredLanguage, UIMessage } from "../types/chat";

export function useConversations() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const refreshConversations = useCallback(async () => {
    try {
      const items = await apiListConversations();
      setConversations(items);
    } catch {
      // Handled gracefully when backend is unreachable
    }
  }, []);

  const selectConversation = useCallback(
    async (id: string): Promise<PreferredLanguage | null> => {
      setLoadingHistory(true);
      try {
        const detail = await apiGetConversation(id);
        setActiveConversationId(detail.id);
        setMessages(
          detail.messages.map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            language: m.language,
            knowledgeBasis: m.knowledge_basis,
            searchQuery: m.search_query,
            sources: m.sources,
            answerMode: m.answer_mode ?? null,
            researchMode: m.research_mode ?? false,
            actionCard: m.action_card ?? null,
            followUpQuestions: m.follow_up_questions ?? [],
            attachments: m.attachments ?? [],
            generatedImages: m.generated_images ?? [],
            createdAt: m.created_at,
          }))
        );
        return detail.preferred_language;
      } finally {
        setLoadingHistory(false);
      }
    },
    []
  );

  const startNewConversation = useCallback(() => {
    setActiveConversationId(null);
    setMessages([]);
  }, []);

  const removeConversation = useCallback(
    async (id: string) => {
      await apiDeleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([]);
      }
    },
    [activeConversationId]
  );

  const clearAllConversations = useCallback(async () => {
    const ids = conversations.map((c) => c.id);
    await Promise.allSettled(ids.map((id) => apiDeleteConversation(id)));
    setConversations([]);
    setActiveConversationId(null);
    setMessages([]);
  }, [conversations]);

  return {
    conversations,
    activeConversationId,
    setActiveConversationId,
    messages,
    setMessages,
    loadingHistory,
    refreshConversations,
    selectConversation,
    startNewConversation,
    removeConversation,
    clearAllConversations,
  };
}
