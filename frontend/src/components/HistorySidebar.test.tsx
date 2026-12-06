import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HistorySidebar } from "./HistorySidebar";
import type { ConversationSummary } from "../types/chat";

afterEach(() => {
  cleanup();
});

const sampleConversations: ConversationSummary[] = [
  {
    id: "conv-pinned",
    title: "Marathi Voice Poetry",
    preferred_language: "mr",
    is_pinned: true,
    pinned_at: "2026-12-06T10:00:00Z",
    title_is_custom: true,
    created_at: "2026-12-06T09:00:00Z",
    updated_at: "2026-12-06T09:30:00Z",
    message_count: 4,
  },
  {
    id: "conv-regular",
    title: "Kyoto Itinerary Planning",
    preferred_language: "en",
    is_pinned: false,
    pinned_at: null,
    title_is_custom: false,
    match_snippet: "Visit Fushimi Inari early morning...",
    match_field: "message",
    created_at: "2026-12-06T08:00:00Z",
    updated_at: "2026-12-06T11:00:00Z",
    message_count: 6,
  },
];

function renderSidebar(overrides: Partial<React.ComponentProps<typeof HistorySidebar>> = {}) {
  const onSearchChange = vi.fn();
  const onSelect = vi.fn();
  const onReset = vi.fn();
  const onRename = vi.fn().mockResolvedValue(undefined);
  const onTogglePin = vi.fn().mockResolvedValue(undefined);
  const onExport = vi.fn().mockResolvedValue(undefined);
  const onDelete = vi.fn().mockResolvedValue(undefined);
  const onClearAll = vi.fn().mockResolvedValue(undefined);

  render(
    <HistorySidebar
      open={true}
      desktopCollapsed={false}
      isGuest={false}
      conversations={sampleConversations}
      activeId="conv-regular"
      activeMessages={[]}
      searchQuery=""
      searchResults={null}
      searchingHistory={false}
      searchError={null}
      onSearchChange={onSearchChange}
      onCloseMobile={vi.fn()}
      onToggleDesktopCollapse={vi.fn()}
      onSelect={onSelect}
      onReset={onReset}
      onRename={onRename}
      onTogglePin={onTogglePin}
      onExport={onExport}
      onDelete={onDelete}
      onClearAll={onClearAll}
      onReuseQuestion={vi.fn()}
      {...overrides}
    />
  );

  return {
    onSearchChange,
    onSelect,
    onRename,
    onTogglePin,
    onExport,
    onDelete,
  };
}

describe("HistorySidebar", () => {
  it("renders separate Pinned and Recent sections with pin indicator", () => {
    renderSidebar();
    expect(screen.getByText("Pinned")).toBeInTheDocument();
    expect(screen.getByText("Recent")).toBeInTheDocument();
    expect(screen.getByText("Marathi Voice Poetry")).toBeInTheDocument();
    expect(screen.getByText("Kyoto Itinerary Planning")).toBeInTheDocument();
    expect(screen.getByLabelText("Pinned conversation")).toBeInTheDocument();
  });

  it("supports search highlighting, clear search button, and empty states", () => {
    const { onSearchChange } = renderSidebar({
      searchQuery: "Fushimi",
      searchResults: [sampleConversations[1]],
    });

    const marks = document.querySelectorAll("mark");
    expect(marks.length).toBeGreaterThan(0);
    expect(marks[0].textContent).toBe("Fushimi");

    const clearBtn = screen.getByLabelText("Clear search");
    fireEvent.click(clearBtn);
    expect(onSearchChange).toHaveBeenCalledWith("");

    cleanup();
    renderSidebar({
      searchQuery: "nonexistent",
      searchResults: [],
    });
    expect(screen.getByText(/No conversations match "nonexistent"/i)).toBeInTheDocument();
  });

  it("renames via three-dot menu and rejects blank titles", async () => {
    const { onRename } = renderSidebar();

    fireEvent.click(screen.getByLabelText("Conversation options for Kyoto Itinerary Planning"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Rename/i }));

    const input = screen.getByLabelText("Edit conversation title");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent("Title cannot be empty.");
    expect(onRename).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "  Kyoto 2027 Plan  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(onRename).toHaveBeenCalledWith("conv-regular", "Kyoto 2027 Plan");
    });
  });

  it("pins, exports TXT/MD/JSON, and confirms before deleting", async () => {
    const { onTogglePin, onExport, onDelete } = renderSidebar();

    // Pin unpinned item
    fireEvent.click(screen.getByLabelText("Conversation options for Kyoto Itinerary Planning"));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Pin conversation$/i }));
    await waitFor(() => {
      expect(onTogglePin).toHaveBeenCalledWith("conv-regular", true);
    });

    // Export JSON
    fireEvent.click(screen.getByLabelText("Conversation options for Marathi Voice Poetry"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Export/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /JSON/i }));
    await waitFor(() => {
      expect(onExport).toHaveBeenCalledWith("conv-pinned", "json", "Marathi Voice Poetry");
    });

    // Delete with confirmation modal (cancel keeps it, confirm deletes it)
    fireEvent.click(screen.getByLabelText("Conversation options for Kyoto Itinerary Planning"));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Delete$/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText("Conversation options for Kyoto Itinerary Planning"));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Delete$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Delete permanently/i }));
    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith("conv-regular");
    });
  });

  it("shows guest empty message when signed out in guest mode", () => {
    renderSidebar({ isGuest: true, conversations: [] });
    expect(
      screen.getByText(/Sign in to save, pin & search conversations/i)
    ).toBeInTheDocument();
  });
});
