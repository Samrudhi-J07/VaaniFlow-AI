import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  AudioWaveform,
  BookOpen,
  Calendar,
  Check,
  ChevronRight,
  Download,
  FileCode2,
  FileJson,
  FileText,
  History,
  Loader2,
  MessageSquare,
  MoreVertical,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plane,
  Plus,
  Scale,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type {
  ConversationExportFormat,
  ConversationSummary,
  UIMessage,
} from "../types/chat";
import { createLiquidPointerHandlers, vfHoverClass } from "../utils/interactiveHover";

interface HistorySidebarProps {
  open: boolean;
  desktopCollapsed: boolean;
  isGuest?: boolean;
  conversations: ConversationSummary[];
  activeId: string | null;
  activeMessages: UIMessage[];
  searchQuery: string;
  searchResults: ConversationSummary[] | null;
  searchingHistory: boolean;
  searchError: string | null;
  onSearchChange: (value: string) => void;
  onCloseMobile: () => void;
  onToggleDesktopCollapse: () => void;
  onSelect: (id: string) => void;
  onReset: () => void;
  onRename: (id: string, title: string) => Promise<ConversationSummary | void>;
  onTogglePin: (id: string, nextPinned: boolean) => Promise<ConversationSummary | void>;
  onExport: (
    id: string,
    format: ConversationExportFormat,
    title?: string
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void> | void;
  onClearAll: () => Promise<void> | void;
  onReuseQuestion: (question: string) => void;
}

interface FloatingMenuState {
  conv: ConversationSummary;
  top: number;
  left: number;
  showExportFormats: boolean;
}

function formatRelativeTime(iso: string): string {
  try {
    const diffMs = Date.now() - new Date(iso).getTime();
    const mins = Math.max(1, Math.floor(diffMs / 60000));
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} hr ago`;
    const days = Math.floor(hours / 24);
    return `${days} day${days > 1 ? "s" : ""} ago`;
  } catch {
    return "";
  }
}

function renderTopicIcon(title: string, isActive: boolean, isPinned?: boolean) {
  const t = title.toLowerCase();
  const cls = `h-3.5 w-3.5 ${
    isActive || isPinned ? "text-emerald-200" : "text-emerald-300/85"
  }`;
  if (t.includes("trip") || t.includes("travel") || t.includes("bali") || t.includes("pune")) {
    return <Plane className={cls} />;
  }
  if (t.includes("study") || t.includes("plan") || t.includes("schedule")) {
    return <Calendar className={cls} />;
  }
  if (t.includes("compare") || t.includes("vs") || t.includes("laptop")) {
    return <Scale className={cls} />;
  }
  if (t.includes("quantum") || t.includes("explain") || t.includes("ai")) {
    return <BookOpen className={cls} />;
  }
  if (t.includes("hello")) {
    return <AudioWaveform className={cls} />;
  }
  return <MessageSquare className={cls} />;
}

function highlightMatch(text: string, query: string) {
  const clean = query.trim();
  if (!clean) return text;
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escaped})`, "ig");
  const parts = text.split(regex);
  if (parts.length <= 1) return text;
  const lowerClean = clean.toLowerCase();
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === lowerClean ? (
          <mark
            key={`${i}-${part}`}
            className="rounded bg-emerald-400/25 px-0.5 text-emerald-100"
          >
            {part}
          </mark>
        ) : (
          <span key={`${i}-${part}`}>{part}</span>
        )
      )}
    </>
  );
}

export function HistorySidebar({
  open,
  desktopCollapsed,
  isGuest = false,
  conversations,
  activeId,
  activeMessages,
  searchQuery,
  searchResults,
  searchingHistory,
  searchError,
  onSearchChange,
  onCloseMobile,
  onToggleDesktopCollapse,
  onSelect,
  onReset,
  onRename,
  onTogglePin,
  onExport,
  onDelete,
  onClearAll,
  onReuseQuestion,
}: HistorySidebarProps) {
  const [showAll, setShowAll] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [menuState, setMenuState] = useState<FloatingMenuState | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [savingRename, setSavingRename] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ConversationSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<ConversationExportFormat | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const editInputRef = useRef<HTMLInputElement | null>(null);
  const panelHandlers = createLiquidPointerHandlers<HTMLElement>();

  const hasActiveSearch = searchQuery.trim().length > 0;

  // Compute displayed list cleanly: instant client title filter while debounced backend results load
  const effectiveConversations = useMemo(() => {
    if (!hasActiveSearch) return conversations;
    if (searchResults !== null) return searchResults;
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.preferred_language.toLowerCase().includes(q)
    );
  }, [conversations, hasActiveSearch, searchQuery, searchResults]);

  const { pinnedList, regularList } = useMemo(() => {
    const pinned: ConversationSummary[] = [];
    const regular: ConversationSummary[] = [];
    for (const c of effectiveConversations) {
      if (c.is_pinned) pinned.push(c);
      else regular.push(c);
    }
    const visibleRegular = showAll || hasActiveSearch ? regular : regular.slice(0, 5);
    return { pinnedList: pinned, regularList: visibleRegular };
  }, [effectiveConversations, hasActiveSearch, showAll]);

  const totalUnpinnedCount = useMemo(
    () => effectiveConversations.filter((c) => !c.is_pinned).length,
    [effectiveConversations]
  );

  const recentQuestions = useMemo(() => {
    return activeMessages
      .filter((m) => m.role === "user" && m.content.trim().length > 0)
      .slice(-3)
      .reverse();
  }, [activeMessages]);

  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingId]);

  // Escape key cancels open menu, rename editor, or delete dialog
  useEffect(() => {
    if (!menuState && !deleteTarget && !editingId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (deleteTarget && !deleting) {
          setDeleteTarget(null);
        } else if (menuState) {
          setMenuState(null);
        } else if (editingId && !savingRename) {
          setEditingId(null);
          setRenameError(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget, deleting, editingId, menuState, savingRename]);

  const openMenuFor = (conv: ConversationSummary, buttonEl: HTMLButtonElement) => {
    if (menuState?.conv.id === conv.id) {
      setMenuState(null);
      return;
    }
    const rect = buttonEl.getBoundingClientRect();
    const menuWidth = 196;
    const estMenuHeight = 205;
    const openUpward = rect.bottom + estMenuHeight > window.innerHeight - 16;
    const top = openUpward
      ? Math.max(12, rect.top - estMenuHeight - 4)
      : Math.min(window.innerHeight - estMenuHeight - 12, rect.bottom + 4);
    const left = Math.min(
      Math.max(12, rect.right - menuWidth),
      window.innerWidth - menuWidth - 12
    );
    setMenuState({
      conv,
      top,
      left,
      showExportFormats: false,
    });
    setActionError(null);
  };

  const startInlineRename = (conv: ConversationSummary) => {
    setMenuState(null);
    setEditingId(conv.id);
    setEditingTitle(conv.title);
    setRenameError(null);
    setActionError(null);
  };

  const commitInlineRename = async (id: string) => {
    const trimmed = editingTitle.trim().replace(/\s+/g, " ");
    if (!trimmed) {
      setRenameError("Title cannot be empty.");
      return;
    }
    setSavingRename(true);
    setRenameError(null);
    try {
      await onRename(id, trimmed);
      setEditingId(null);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : "Could not rename conversation.");
    } finally {
      setSavingRename(false);
    }
  };

  const handleTogglePinClick = async (conv: ConversationSummary) => {
    setMenuState(null);
    setActionError(null);
    try {
      await onTogglePin(conv.id, !conv.is_pinned);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not update pin state.");
    }
  };

  const handleExportClick = async (
    conv: ConversationSummary,
    format: ConversationExportFormat
  ) => {
    setExportingFormat(format);
    setActionError(null);
    try {
      await onExport(conv.id, format, conv.title);
      setMenuState(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not export conversation.");
    } finally {
      setExportingFormat(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    try {
      await onDelete(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not delete conversation.");
    } finally {
      setDeleting(false);
    }
  };

  const renderConversationCard = (conv: ConversationSummary, idx: number) => {
    const isActive = conv.id === activeId;
    const isEditing = editingId === conv.id;
    const isMenuOpen = menuState?.conv.id === conv.id;

    return (
      <div
        key={conv.id}
        style={{ animationDelay: `${Math.min(idx * 35, 210)}ms` }}
        className={`vf-side-card vf-stagger-item ${vfHoverClass("nav")} vf-tilt-card group relative flex items-center justify-between gap-1.5 rounded-2xl px-2.5 py-2 transition-all duration-200 ${
          isActive ? "vf-side-card-active" : ""
        }`}
      >
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-2.5 bottom-2.5 w-[2.5px] rounded-full bg-gradient-to-b from-emerald-300 via-emerald-400 to-teal-300 shadow-[0_0_10px_rgba(52,211,153,0.65)]"
          />
        )}

        {isEditing ? (
          <div className="flex min-w-0 flex-1 flex-col gap-1 px-1 py-0.5">
            <div className="flex items-center gap-1">
              <input
                ref={editInputRef}
                type="text"
                value={editingTitle}
                maxLength={120}
                disabled={savingRename}
                onChange={(e) => {
                  setEditingTitle(e.target.value);
                  if (renameError) setRenameError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void commitInlineRename(conv.id);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setEditingId(null);
                    setRenameError(null);
                  }
                }}
                aria-label="Edit conversation title"
                placeholder="Conversation title..."
                className="min-w-0 flex-1 rounded-lg border border-emerald-300/45 bg-black/50 px-2 py-1 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-400"
              />
              <button
                type="button"
                disabled={savingRename}
                onClick={() => void commitInlineRename(conv.id)}
                aria-label="Save title"
                title="Save title"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/40 cursor-pointer disabled:opacity-50"
              >
                {savingRename ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Check className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                disabled={savingRename}
                onClick={() => {
                  setEditingId(null);
                  setRenameError(null);
                }}
                aria-label="Cancel rename"
                title="Cancel"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white/10 text-slate-300 hover:bg-white/20 cursor-pointer disabled:opacity-50"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            {renameError && (
              <span className="text-[10.5px] text-rose-300" role="alert">
                {renameError}
              </span>
            )}
          </div>
        ) : (
          <>
            <button
              type="button"
              aria-current={isActive ? "page" : undefined}
              onClick={() => {
                onSelect(conv.id);
                onCloseMobile();
              }}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1 py-0.5 text-left focus-visible:outline-2 focus-visible:outline-emerald-300 focus-visible:outline-offset-2 cursor-pointer"
              title={conv.title}
            >
              <span
                className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-1 transition-all duration-200 group-hover:scale-[1.06] ${
                  isActive
                    ? "bg-emerald-400/24 ring-emerald-300/60 shadow-[0_0_14px_rgba(52,211,153,0.28)]"
                    : conv.is_pinned
                      ? "bg-emerald-500/14 ring-emerald-300/35"
                      : "bg-white/[0.05] ring-white/[0.14] group-hover:ring-emerald-300/45"
                }`}
              >
                {renderTopicIcon(conv.title, isActive, conv.is_pinned)}
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <p className="line-clamp-1 text-[13px] font-medium text-[#F4F7F5]">
                    {hasActiveSearch
                      ? highlightMatch(conv.title, searchQuery)
                      : conv.title}
                  </p>
                  {conv.is_pinned && (
                    <Pin
                      className="h-3 w-3 shrink-0 text-emerald-300/90"
                      aria-label="Pinned conversation"
                    />
                  )}
                </div>
                {hasActiveSearch && conv.match_snippet ? (
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-emerald-200/75">
                    {highlightMatch(conv.match_snippet, searchQuery)}
                  </p>
                ) : (
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {formatRelativeTime(conv.updated_at)}
                    {conv.message_count > 0 ? ` · ${conv.message_count} msg` : ""}
                  </p>
                )}
              </div>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openMenuFor(conv, e.currentTarget);
              }}
              aria-label={`Conversation options for ${conv.title}`}
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              title="More options"
              className={`${vfHoverClass("icon")} inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition cursor-pointer ${
                isMenuOpen || isActive
                  ? "opacity-100 bg-white/[0.08] text-emerald-200"
                  : "opacity-80 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 hover:bg-white/10 hover:text-white"
              }`}
            >
              <MoreVertical className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </div>
    );
  };

  return (
    <>
      {open && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 z-30 bg-black/65 backdrop-blur-xs lg:hidden"
        />
      )}

      <aside
        aria-label="Recent conversations drawer"
        {...panelHandlers}
        className={`fixed inset-y-3 left-3 z-40 w-[290px] flex-col overflow-hidden vf-side-panel vf-hover-panel vf-side-panel-left transition-all duration-300 lg:static lg:inset-auto lg:z-10 lg:h-full lg:w-[264px] xl:w-[276px] 2xl:w-[306px] lg:shrink-0 ${
          open ? "flex" : "hidden"
        } ${desktopCollapsed ? "lg:hidden" : "lg:flex"}`}
      >
        {/* Pinned Non-Scrolling Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-4 pt-4 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500/14 ring-1 ring-emerald-300/35 shadow-[0_0_14px_rgba(52,211,153,0.16),inset_0_1px_0_rgba(241,245,249,0.2)]">
              <History className="h-3.5 w-3.5 text-emerald-300" />
            </span>
            <span className="text-sm font-medium tracking-tight text-[#F4F7F5]">
              Recent Conversations
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onReset();
                onCloseMobile();
              }}
              className={`${vfHoverClass("icon")} inline-flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400/22 via-emerald-500/12 to-slate-200/[0.08] text-emerald-200 ring-1 ring-emerald-300/35 shadow-[0_6px_16px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(241,245,249,0.22)] cursor-pointer`}
              title="New conversation"
              aria-label="New conversation"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleDesktopCollapse}
              className={`${vfHoverClass("icon")} hidden lg:inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer`}
              aria-label="Collapse history drawer"
              title="Collapse"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onCloseMobile}
              className={`${vfHoverClass("icon")} inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white lg:hidden cursor-pointer`}
              aria-label="Close history drawer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Always-Available Search Bar */}
        <div className="shrink-0 px-3.5 pt-2.5 pb-1.5">
          <div className="vf-side-search vf-hover-panel vf-hover-input group flex items-center gap-2 rounded-full px-3.5 py-2">
            <Search
              aria-hidden="true"
              className="h-3.5 w-3.5 shrink-0 text-slate-400 transition-colors duration-200 group-focus-within:text-emerald-300"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && searchQuery) {
                  e.stopPropagation();
                  onSearchChange("");
                }
              }}
              placeholder="Search conversations..."
              aria-label="Search conversation history"
              className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            {searchingHistory && (
              <Loader2
                aria-label="Searching"
                className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-300"
              />
            )}
            {searchQuery.length > 0 && (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="Clear search"
                title="Clear search"
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {(actionError || searchError) && (
          <div
            role="alert"
            className="mx-3.5 mt-1 flex items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-950/50 px-3 py-1.5 text-[11px] text-rose-200"
          >
            <span className="truncate">{actionError || searchError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss error"
              className="text-rose-300 hover:text-white cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* Scrollable Pinned & Regular Conversations */}
        <div className="vf-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 py-2 space-y-3">
          {effectiveConversations.length === 0 ? (
            <div className="px-3 py-6 text-center space-y-2">
              <p className="text-xs text-slate-400">
                {hasActiveSearch
                  ? `No conversations match "${searchQuery.trim()}"`
                  : isGuest
                    ? "Sign in to save, pin & search conversations"
                    : "Your voice conversations appear here"}
              </p>
              {hasActiveSearch && (
                <button
                  type="button"
                  onClick={() => onSearchChange("")}
                  className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-3 py-1 text-[11px] text-emerald-200 ring-1 ring-emerald-400/30 hover:bg-emerald-500/20 cursor-pointer"
                >
                  Clear search
                </button>
              )}
            </div>
          ) : (
            <>
              {pinnedList.length > 0 && (
                <section aria-label="Pinned conversations" className="space-y-1.5">
                  <div className="flex items-center gap-1.5 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-emerald-300/80">
                    <Pin className="h-3 w-3" />
                    <span>Pinned</span>
                  </div>
                  <div className="space-y-1.5">
                    {pinnedList.map((conv, idx) => renderConversationCard(conv, idx))}
                  </div>
                </section>
              )}

              {regularList.length > 0 && (
                <section aria-label="Recent conversations" className="space-y-1.5">
                  {pinnedList.length > 0 && (
                    <div className="px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400/85">
                      Recent
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {regularList.map((conv, idx) =>
                      renderConversationCard(conv, pinnedList.length + idx)
                    )}
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        {/* Recent Questions in Active Session */}
        {recentQuestions.length > 0 && (
          <div className="shrink-0 border-t border-white/[0.06] px-3.5 py-2.5">
            <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">
              In Session
            </p>
            <div className="space-y-1">
              {recentQuestions.map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    onReuseQuestion(q.content);
                    onCloseMobile();
                  }}
                  className={`${vfHoverClass("nav")} block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:text-emerald-200 cursor-pointer`}
                  title={q.content}
                >
                  {q.content}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Footer: View All + Clear */}
        {conversations.length > 0 && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.06] px-4 py-3">
            {confirmClearAll ? (
              <div className="flex w-full items-center justify-between text-xs">
                <span className="text-amber-200">Clear all?</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClearAll(false);
                      void onClearAll();
                    }}
                    className={`${vfHoverClass("chip")} rounded-full bg-amber-500/25 px-3 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/40 cursor-pointer`}
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    className={`${vfHoverClass("chip")} rounded-full bg-white/10 px-3 py-1 text-[11px] text-slate-300 hover:bg-white/15 cursor-pointer`}
                  >
                    No
                  </button>
                </div>
              </div>
            ) : (
              <>
                {totalUnpinnedCount > 5 && !hasActiveSearch ? (
                  <button
                    type="button"
                    onClick={() => setShowAll((v) => !v)}
                    className={`${vfHoverClass("chip")} group inline-flex items-center gap-1.5 rounded-full bg-white/[0.055] px-3 py-1.5 text-xs font-medium text-slate-200 ring-1 ring-white/[0.11] hover:text-emerald-200 cursor-pointer`}
                  >
                    <span>{showAll ? "Show Less" : "View All"}</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5 text-emerald-300/90" />
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-500">
                    {conversations.length} session{conversations.length === 1 ? "" : "s"}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  className={`${vfHoverClass("chip")} rounded-full px-3 py-1.5 text-xs text-slate-400 ring-1 ring-transparent hover:ring-amber-400/25 hover:text-amber-300 cursor-pointer`}
                  aria-label="Clear history"
                >
                  Clear
                </button>
              </>
            )}
          </div>
        )}
      </aside>

      {/* Floating Three-Dot Action Menu (viewport-safe positioning, never clipped by scroll) */}
      {menuState && (
        <>
          <div
            onClick={() => setMenuState(null)}
            className="fixed inset-0 z-40"
            aria-hidden="true"
          />
          <div
            role="menu"
            aria-label={`Actions for ${menuState.conv.title}`}
            style={{ top: menuState.top, left: menuState.left }}
            className="fixed z-50 w-48 rounded-2xl border border-emerald-300/25 bg-[#07160E]/95 p-1.5 text-xs text-slate-100 shadow-[0_18px_45px_rgba(0,0,0,0.75)] backdrop-blur-xl"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => startInlineRename(menuState.conv)}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-emerald-500/15 hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-emerald-300 cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5 text-emerald-300" />
              <span>Rename</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => void handleTogglePinClick(menuState.conv)}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-emerald-500/15 hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-emerald-300 cursor-pointer"
            >
              {menuState.conv.is_pinned ? (
                <>
                  <PinOff className="h-3.5 w-3.5 text-emerald-300" />
                  <span>Unpin conversation</span>
                </>
              ) : (
                <>
                  <Pin className="h-3.5 w-3.5 text-emerald-300" />
                  <span>Pin conversation</span>
                </>
              )}
            </button>

            <button
              type="button"
              role="menuitem"
              aria-expanded={menuState.showExportFormats}
              onClick={() =>
                setMenuState((prev) =>
                  prev
                    ? { ...prev, showExportFormats: !prev.showExportFormats }
                    : null
                )
              }
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left hover:bg-emerald-500/15 hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-emerald-300 cursor-pointer"
            >
              <span className="flex items-center gap-2.5">
                <Download className="h-3.5 w-3.5 text-emerald-300" />
                <span>Export</span>
              </span>
              <ChevronRight
                className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                  menuState.showExportFormats ? "rotate-90 text-emerald-300" : ""
                }`}
              />
            </button>

            {menuState.showExportFormats && (
              <div className="mx-1 mb-1 mt-0.5 grid grid-cols-3 gap-1 rounded-xl bg-black/40 p-1 ring-1 ring-white/10">
                {(
                  [
                    { id: "txt", label: "TXT", Icon: FileText },
                    { id: "md", label: "MD", Icon: FileCode2 },
                    { id: "json", label: "JSON", Icon: FileJson },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    role="menuitem"
                    disabled={exportingFormat !== null}
                    onClick={() => void handleExportClick(menuState.conv, id)}
                    className="flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[10.5px] font-medium text-slate-200 hover:bg-emerald-500/20 hover:text-emerald-200 cursor-pointer disabled:opacity-50"
                  >
                    {exportingFormat === id ? (
                      <Loader2 className="h-3 w-3 animate-spin text-emerald-300" />
                    ) : (
                      <Icon className="h-3 w-3 text-emerald-300" />
                    )}
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="my-1 border-t border-white/10" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = menuState.conv;
                setMenuState(null);
                setDeleteTarget(target);
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-rose-300 hover:bg-rose-500/15 hover:text-rose-200 focus-visible:outline-2 focus-visible:outline-rose-300 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </>
      )}

      {/* Delete Confirmation Dialog */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-conv-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-sm rounded-2xl border border-emerald-300/25 bg-[#06130C] p-5 text-slate-100 shadow-[0_24px_60px_rgba(0,0,0,0.85)] space-y-4">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/35">
                <AlertTriangle className="h-4.5 w-4.5" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 id="delete-conv-title" className="text-sm font-semibold text-white">
                  Delete conversation?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-300/85">
                  This will permanently remove{" "}
                  <span className="font-medium text-emerald-200">
                    "{deleteTarget.title}"
                  </span>{" "}
                  and all of its messages. This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl bg-white/[0.08] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.14] cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600/85 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer disabled:opacity-60"
              >
                {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Delete permanently</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
