import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../services/api";
import { sortConversations, useConversations } from "./useConversations";
import type { ConversationSummary } from "../types/chat";

vi.mock("../services/api", async () => {
  const actual = await vi.importActual<typeof import("../services/api")>("../services/api");
  return {
    ...actual,
    listConversations: vi.fn(),
    searchConversations: vi.fn(),
    getConversation: vi.fn(),
    renameConversation: vi.fn(),
    pinConversation: vi.fn(),
    deleteConversation: vi.fn(),
  };
});

const itemA: ConversationSummary = {
  id: "a",
  title: "First chat",
  preferred_language: "en",
  is_pinned: false,
  pinned_at: null,
  created_at: "2026-12-06T09:00:00Z",
  updated_at: "2026-12-06T10:00:00Z",
  message_count: 2,
};

const itemB: ConversationSummary = {
  id: "b",
  title: "Second chat",
  preferred_language: "hi",
  is_pinned: false,
  pinned_at: null,
  created_at: "2026-12-06T09:30:00Z",
  updated_at: "2026-12-06T11:00:00Z",
  message_count: 3,
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useConversations", () => {
  it("sorts pinned conversations above regular ones", () => {
    const sorted = sortConversations([
      itemB,
      { ...itemA, is_pinned: true, pinned_at: "2026-12-06T12:00:00Z" },
    ]);
    expect(sorted.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("performs debounced backend search without overlapping race conditions", async () => {
    vi.useFakeTimers();
    vi.mocked(api.searchConversations).mockResolvedValue([itemA]);

    const { result } = renderHook(() => useConversations());

    act(() => {
      result.current.setSearchQuery("Fir");
      result.current.setSearchQuery("First");
    });

    expect(api.searchConversations).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });

    expect(api.searchConversations).toHaveBeenCalledTimes(1);
    expect(api.searchConversations).toHaveBeenCalledWith("First", expect.any(AbortSignal));
    expect(result.current.searchResults).toEqual([itemA]);
  });

  it("rolls back optimistic rename and pin on API failure and resets active chat on delete", async () => {
    vi.mocked(api.listConversations).mockResolvedValue([itemA, itemB]);
    vi.mocked(api.renameConversation).mockRejectedValueOnce(new Error("Rename rejected"));
    vi.mocked(api.pinConversation).mockRejectedValueOnce(new Error("Pin failed"));
    vi.mocked(api.deleteConversation).mockResolvedValueOnce(undefined);

    const { result } = renderHook(() => useConversations());
    await act(async () => {
      await result.current.refreshConversations();
      result.current.setActiveConversationId("b");
    });

    // Rename failure rolls back title cleanly
    await expect(
      act(async () => {
        await result.current.renameConversationItem("a", "New Title");
      })
    ).rejects.toThrow("Rename rejected");
    await waitFor(() => {
      expect(result.current.conversations.find((c) => c.id === "a")?.title).toBe("First chat");
    });

    // Pin failure rolls back pin state cleanly
    await expect(
      act(async () => {
        await result.current.togglePinConversation("a", true);
      })
    ).rejects.toThrow("Pin failed");
    expect(result.current.conversations.find((c) => c.id === "a")?.is_pinned).toBe(false);

    // Deleting active conversation clears activeConversationId and removes card
    await act(async () => {
      await result.current.removeConversation("b");
    });
    expect(result.current.activeConversationId).toBeNull();
    expect(result.current.conversations.map((c) => c.id)).toEqual(["a"]);
  });
});
