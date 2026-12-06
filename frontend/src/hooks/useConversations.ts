import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteConversation as apiDeleteConversation,
  exportConversationFile as apiExportConversationFile,
  getConversation as apiGetConversation,
  listConversations as apiListConversations,
  pinConversation as apiPinConversation,
  renameConversation as apiRenameConversation,
  searchConversations as apiSearchConversations,
} from "../services/api";
import type {
  ConversationExportFormat,
  ConversationSummary,
  PreferredLanguage,
  UIMessage,
} from "../types/chat";

export function sortConversations(list: ConversationSummary[]): ConversationSummary[] {
  return [...list].sort((a, b) => {
    const aPinned = a.is_pinned ? 1 : 0;
    const bPinned = b.is_pinned ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    if (aPinned && bPinned) {
      const aPinTime = a.pinned_at ?? a.updated_at;
      const bPinTime = b.pinned_at ?? b.updated_at;
      if (aPinTime !== bPinTime) return bPinTime.localeCompare(aPinTime);
    }
    return b.updated_at.localeCompare(a.updated_at);
  });
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function useConversations() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ConversationSummary[] | null>(null);
  const [searchingHistory, setSearchingHistory] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);

  const refreshConversations = useCallback(async () => {
    try {
      const items = await apiListConversations();
      setConversations(sortConversations(items));
    } catch {
      // Handled gracefully when backend is unreachable
    }
  }, []);

  // Debounced race-condition-safe backend search across titles & messages
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      searchSeqRef.current += 1;
      setSearchResults(null);
      setSearchingHistory(false);
      setSearchError(null);
      return;
    }

    const seq = ++searchSeqRef.current;
    const controller = new AbortController();
    setSearchingHistory(true);
    setSearchError(null);

    const timer = window.setTimeout(async () => {
      try {
        const items = await apiSearchConversations(trimmed, controller.signal);
        if (searchSeqRef.current !== seq) return;
        setSearchResults(sortConversations(items));
      } catch (err) {
        if (controller.signal.aborted || searchSeqRef.current !== seq) return;
        setSearchError(err instanceof Error ? err.message : "Search failed.");
      } finally {
        if (searchSeqRef.current === seq) {
          setSearchingHistory(false);
        }
      }
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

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

  const renameConversationItem = useCallback(
    async (id: string, rawTitle: string): Promise<ConversationSummary> => {
      const cleanTitle = rawTitle.trim().replace(/\s+/g, " ");
      if (!cleanTitle) {
        throw new Error("Conversation title cannot be empty.");
      }

      const prevConversations = conversations;
      const prevSearch = searchResults;

      const patchList = (list: ConversationSummary[]) =>
        list.map((c) =>
          c.id === id ? { ...c, title: cleanTitle, title_is_custom: true } : c
        );

      setConversations(patchList);
      if (prevSearch) setSearchResults(patchList(prevSearch));

      try {
        const updated = await apiRenameConversation(id, cleanTitle);
        setConversations((curr) =>
          sortConversations(curr.map((c) => (c.id === id ? { ...c, ...updated } : c)))
        );
        setSearchResults((curr) =>
          curr
            ? sortConversations(curr.map((c) => (c.id === id ? { ...c, ...updated } : c)))
            : null
        );
        return updated;
      } catch (err) {
        setConversations(prevConversations);
        setSearchResults(prevSearch);
        throw err;
      }
    },
    [conversations, searchResults]
  );

  const togglePinConversation = useCallback(
    async (id: string, nextPinned: boolean): Promise<ConversationSummary> => {
      const prevConversations = conversations;
      const prevSearch = searchResults;
      const optimisticPinTime = nextPinned ? new Date().toISOString() : null;

      const patchList = (list: ConversationSummary[]) =>
        sortConversations(
          list.map((c) =>
            c.id === id ? { ...c, is_pinned: nextPinned, pinned_at: optimisticPinTime } : c
          )
        );

      setConversations(patchList);
      if (prevSearch) setSearchResults(patchList(prevSearch));

      try {
        const updated = await apiPinConversation(id, nextPinned);
        setConversations((curr) =>
          sortConversations(curr.map((c) => (c.id === id ? { ...c, ...updated } : c)))
        );
        setSearchResults((curr) =>
          curr
            ? sortConversations(curr.map((c) => (c.id === id ? { ...c, ...updated } : c)))
            : null
        );
        return updated;
      } catch (err) {
        setConversations(prevConversations);
        setSearchResults(prevSearch);
        throw err;
      }
    },
    [conversations, searchResults]
  );

  const removeConversation = useCallback(
    async (id: string) => {
      const prevConversations = conversations;
      const prevSearch = searchResults;

      setConversations((prev) => prev.filter((c) => c.id !== id));
      setSearchResults((prev) => (prev ? prev.filter((c) => c.id !== id) : null));

      try {
        await apiDeleteConversation(id);
        if (activeConversationId === id) {
          setActiveConversationId(null);
          setMessages([]);
        }
      } catch (err) {
        setConversations(prevConversations);
        setSearchResults(prevSearch);
        throw err;
      }
    },
    [activeConversationId, conversations, searchResults]
  );

  const clearAllConversations = useCallback(async () => {
    const ids = conversations.map((c) => c.id);
    await Promise.allSettled(ids.map((id) => apiDeleteConversation(id)));
    setConversations([]);
    setSearchResults(null);
    setSearchQuery("");
    setActiveConversationId(null);
    setMessages([]);
  }, [conversations]);

  const exportConversation = useCallback(
    async (id: string, format: ConversationExportFormat, title?: string) => {
      const { blob, filename } = await apiExportConversationFile(id, format, title);
      triggerBrowserDownload(blob, filename);
    },
    []
  );

  return {
    conversations,
    activeConversationId,
    setActiveConversationId,
    messages,
    setMessages,
    loadingHistory,
    searchQuery,
    setSearchQuery,
    searchResults,
    searchingHistory,
    searchError,
    refreshConversations,
    selectConversation,
    startNewConversation,
    renameConversationItem,
    togglePinConversation,
    removeConversation,
    clearAllConversations,
    exportConversation,
  };
}
