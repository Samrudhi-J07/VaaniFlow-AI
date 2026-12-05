import { useMemo, useState } from "react";
import {
  ArrowRight,
  AudioWaveform,
  BookOpen,
  Calendar,
  Check,
  History,
  MessageSquare,
  PanelLeftClose,
  Plane,
  Plus,
  Scale,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { ConversationSummary, UIMessage } from "../types/chat";
import { createLiquidPointerHandlers, vfHoverClass } from "../utils/interactiveHover";

interface HistorySidebarProps {
  open: boolean;
  desktopCollapsed: boolean;
  conversations: ConversationSummary[];
  activeId: string | null;
  activeMessages: UIMessage[];
  onCloseMobile: () => void;
  onToggleDesktopCollapse: () => void;
  onSelect: (id: string) => void;
  onReset: () => void;
  onDelete: (id: string) => Promise<void> | void;
  onClearAll: () => Promise<void> | void;
  onReuseQuestion: (question: string) => void;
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

function renderTopicIcon(title: string, isActive: boolean) {
  const t = title.toLowerCase();
  const cls = `h-3.5 w-3.5 ${isActive ? "text-emerald-200" : "text-emerald-300/85"}`;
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

export function HistorySidebar({
  open,
  desktopCollapsed,
  conversations,
  activeId,
  activeMessages,
  onCloseMobile,
  onToggleDesktopCollapse,
  onSelect,
  onReset,
  onDelete,
  onClearAll,
  onReuseQuestion,
}: HistorySidebarProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const panelHandlers = createLiquidPointerHandlers<HTMLElement>();

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = !q
      ? conversations
      : conversations.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.preferred_language.toLowerCase().includes(q)
        );
    return showAll || q ? list : list.slice(0, 5);
  }, [conversations, searchQuery, showAll]);

  const recentQuestions = useMemo(() => {
    return activeMessages
      .filter((m) => m.role === "user" && m.content.trim().length > 0)
      .slice(-3)
      .reverse();
  }, [activeMessages]);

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

        {/* Minimal Search Filter */}
        {conversations.length > 3 && (
          <div className="shrink-0 px-3.5 pt-2.5 pb-2">
            <div className="vf-side-search vf-hover-panel vf-hover-input group flex items-center gap-2 rounded-full px-3.5 py-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-400 transition-colors duration-200 group-focus-within:text-emerald-300" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search history..."
                aria-label="Search conversation history"
                className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* Conversation List with Circular Emerald Icon Badges */}
        <div className="vf-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 py-2.5 space-y-2">
          {filteredConversations.length === 0 ? (
            <div className="px-3 py-6 text-center">
              <p className="text-xs text-slate-400">
                {conversations.length === 0
                  ? "Your voice conversations appear here"
                  : "No matching sessions"}
              </p>
            </div>
          ) : (
            filteredConversations.map((conv, idx) => {
              const isActive = conv.id === activeId;
              const isConfirming = confirmDeleteId === conv.id;
              return (
                <div
                  key={conv.id}
                  style={{ animationDelay: `${Math.min(idx * 40, 220)}ms` }}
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
                  <button
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => {
                      setConfirmDeleteId(null);
                      onSelect(conv.id);
                      onCloseMobile();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1 py-0.5 text-left focus-visible:outline-2 focus-visible:outline-emerald-300 focus-visible:outline-offset-2 cursor-pointer"
                    title={conv.title}
                  >
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ring-1 transition-all duration-200 group-hover:scale-[1.08] group-hover:-rotate-6 ${
                        isActive
                          ? "bg-emerald-400/24 ring-emerald-300/60 shadow-[0_0_14px_rgba(52,211,153,0.28),inset_0_1px_0_rgba(241,245,249,0.25)]"
                          : "bg-white/[0.05] ring-white/[0.14] group-hover:ring-emerald-300/45 group-hover:shadow-[0_0_12px_rgba(52,211,153,0.16)]"
                      }`}
                    >
                      {renderTopicIcon(conv.title, isActive)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-1 text-[13px] font-medium text-[#F4F7F5]">
                        {conv.title}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {formatRelativeTime(conv.updated_at)}
                      </p>
                    </div>
                  </button>

                  {isConfirming ? (
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          void onDelete(conv.id);
                        }}
                        aria-label="Confirm delete"
                        className={`${vfHoverClass("icon")} rounded bg-amber-500/25 p-1 text-amber-200 hover:bg-amber-500/40 cursor-pointer`}
                      >
                        <Check className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        aria-label="Cancel delete"
                        className={`${vfHoverClass("icon")} rounded bg-white/10 p-1 text-slate-300 hover:bg-white/20 cursor-pointer`}
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(conv.id)}
                      aria-label={`Delete ${conv.title}`}
                      className={`${vfHoverClass("icon")} mr-1 rounded p-1 text-slate-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-amber-300 cursor-pointer`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })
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
                <button
                  type="button"
                  onClick={() => setShowAll((v) => !v)}
                  className={`${vfHoverClass("chip")} group inline-flex items-center gap-1.5 rounded-full bg-white/[0.055] px-3 py-1.5 text-xs font-medium text-slate-200 ring-1 ring-white/[0.11] hover:text-emerald-200 cursor-pointer`}
                >
                  <span>{showAll ? "Show Less" : "View All"}</span>
                  <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5 text-emerald-300/90" />
                </button>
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
    </>
  );
}
