import type { AnswerMode, PreferredLanguage } from "../types/chat";

export type WorkspaceCommand =
  | { type: "open_history" }
  | { type: "close_history" }
  | { type: "open_intelligence" }
  | { type: "close_intelligence" }
  | { type: "open_memory" }
  | { type: "set_memory_enabled"; enabled: boolean }
  | { type: "clear_memory" }
  | { type: "new_conversation" }
  | { type: "stop_speaking" }
  | { type: "replay_audio" }
  | { type: "copy_answer" }
  | { type: "expand_answer"; expanded: boolean }
  | { type: "toggle_step"; stepIndex: number; checked?: boolean }
  | { type: "set_research_mode"; enabled: boolean }
  | { type: "set_answer_mode"; mode: AnswerMode }
  | { type: "set_language"; language: PreferredLanguage };

export interface CommandParseResult {
  handledDirectly: boolean;
  commands: WorkspaceCommand[];
  statusFeedback?: string;
  strippedQuery?: string;
}

const ORDINAL_MAP: Record<string, number> = {
  first: 1,
  "1st": 1,
  one: 1,
  "1": 1,
  पहिला: 1,
  पहिली: 1,
  पहला: 1,
  second: 2,
  "2nd": 2,
  two: 2,
  "2": 2,
  दुसरा: 2,
  दुसरी: 2,
  दूसरा: 2,
  third: 3,
  "3rd": 3,
  three: 3,
  "3": 3,
  तिसरा: 3,
  तीसरा: 3,
  fourth: 4,
  "4th": 4,
  four: 4,
  "4": 4,
  fifth: 5,
  "5th": 5,
  five: 5,
  "5": 5,
  sixth: 6,
  "6th": 6,
  six: 6,
  "6": 6,
};

function isShortCommand(text: string, maxWords = 7): boolean {
  return text.trim().split(/\s+/).length <= maxWords;
}

export function parseVoiceWorkspaceInput(rawInput: string): CommandParseResult {
  const cleaned = rawInput.trim();
  if (!cleaned) {
    return { handledDirectly: false, commands: [] };
  }
  const lower = cleaned.toLowerCase();
  const commands: WorkspaceCommand[] = [];
  const short = isShortCommand(cleaned);

  // 1. Speech & Interruption commands
  if (
    short &&
    /^(?:please\s+)?(?:stop(?:\s+speaking|\s+talking|\s+audio)?|be\s+quiet|mute\s+voice|थांबा|थांब|बोलणं\s+थांबवा|चुप\s+रहो|बंद\s+करो)[.!?।]*$/i.test(
      cleaned
    )
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "stop_speaking" }],
      statusFeedback: "Speech playback stopped.",
    };
  }

  if (
    short &&
    /^(?:please\s+)?(?:read\s+(?:that\s+)?again|replay(?:\s+audio)?|speak\s+that\s+again|पुन्हा\s+वाचा|फिर\s+से\s+सुनाओ)[.!?।]*$/i.test(
      cleaned
    )
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "replay_audio" }],
      statusFeedback: "Replaying latest response.",
    };
  }

  // 2. Spatial Panel & Workspace Navigation commands
  if (
    short &&
    /^(?:please\s+)?(?:open|show)\s+(?:the\s+)?(?:conversation\s+)?history(?:\s+panel|\s+sidebar)?[.!?]*$/i.test(
      cleaned
    )
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "open_history" }],
      statusFeedback: "Opened conversation history.",
    };
  }

  if (
    short &&
    /^(?:please\s+)?(?:close|hide|collapse)\s+(?:the\s+)?(?:conversation\s+)?history(?:\s+panel|\s+sidebar)?[.!?]*$/i.test(
      cleaned
    )
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "close_history" }],
      statusFeedback: "Collapsed history panel.",
    };
  }

  if (
    short &&
    /^(?:please\s+)?(?:open|show)\s+(?:the\s+)?(?:intelligence|results?|citations?|sources?|insights?)(?:\s+panel)?[.!?]*$/i.test(
      cleaned
    )
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "open_intelligence" }],
      statusFeedback: "Opened Intelligence Results panel.",
    };
  }

  if (
    short &&
    /^(?:please\s+)?(?:close|hide|collapse)\s+(?:the\s+)?(?:intelligence|results?|insights?)(?:\s+panel)?[.!?]*$/i.test(
      cleaned
    )
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "close_intelligence" }],
      statusFeedback: "Collapsed Intelligence panel.",
    };
  }

  if (
    short &&
    /^(?:please\s+)?(?:new\s+(?:conversation|chat|session)|start\s+over|reset(?:\s+conversation|\s+session)?|नवीन\s+संभाषण|नई\s+बातचीत)[.!?।]*$/i.test(
      cleaned
    )
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "new_conversation" }],
      statusFeedback: "Started a fresh session.",
    };
  }

  // 3. Action Card Controls: check/uncheck steps, expand/collapse, copy
  const stepMatch = cleaned.match(
    /^(?:please\s+)?(check|mark|complete|done|uncheck|clear)\s+(?:the\s+)?(?:(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th)\s+)?(?:step|item|task)?\s*([1-6]|one|two|three|four|five|six)?(?:\s+(?:as\s+)?done)?[.!?]*$/i
  );
  if (stepMatch) {
    const verb = stepMatch[1].toLowerCase();
    const token = (stepMatch[2] || stepMatch[3] || "").toLowerCase();
    const num = ORDINAL_MAP[token];
    if (num) {
      const checked = verb === "uncheck" || verb === "clear" ? false : true;
      return {
        handledDirectly: true,
        commands: [{ type: "toggle_step", stepIndex: num - 1, checked }],
        statusFeedback: `${checked ? "Checked" : "Unchecked"} step ${num}.`,
      };
    }
  }

  if (short && /^(?:expand|show\s+full)\s+(?:the\s+)?(?:answer|response|card)[.!?]*$/i.test(cleaned)) {
    return {
      handledDirectly: true,
      commands: [{ type: "expand_answer", expanded: true }],
      statusFeedback: "Expanded latest answer.",
    };
  }

  if (short && /^(?:collapse|minimize)\s+(?:the\s+)?(?:answer|response|card)[.!?]*$/i.test(cleaned)) {
    return {
      handledDirectly: true,
      commands: [{ type: "expand_answer", expanded: false }],
      statusFeedback: "Collapsed latest answer.",
    };
  }

  if (short && /^(?:copy)\s+(?:the\s+)?(?:answer|response|reply)[.!?]*$/i.test(cleaned)) {
    return {
      handledDirectly: true,
      commands: [{ type: "copy_answer" }],
      statusFeedback: "Copied latest response to clipboard.",
    };
  }

  // 4. Privacy & Conversational Memory commands
  if (
    short &&
    /^(?:open|show)\s+(?:the\s+)?(?:memory|privacy)(?:\s+settings|\s+controls|\s+panel)?[.!?]*$/i.test(
      cleaned
    )
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "open_memory" }],
      statusFeedback: "Opened Memory & Privacy controls.",
    };
  }

  if (
    short &&
    /^(?:enable|turn\s+on|activate)\s+(?:conversational\s+)?memory[.!?]*$/i.test(cleaned)
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "set_memory_enabled", enabled: true }],
      statusFeedback: "Conversational memory enabled.",
    };
  }

  if (
    short &&
    /^(?:disable|pause|turn\s+off)\s+(?:conversational\s+)?memory[.!?]*$/i.test(cleaned)
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "set_memory_enabled", enabled: false }],
      statusFeedback: "Conversational memory paused.",
    };
  }

  if (
    short &&
    /^(?:clear|delete|wipe|forget)\s+(?:all\s+|my\s+)?(?:saved\s+)?memor(?:y|ies)[.!?]*$/i.test(
      cleaned
    )
  ) {
    return {
      handledDirectly: true,
      commands: [{ type: "clear_memory" }],
      statusFeedback: "Cleared saved conversational memories.",
    };
  }

  // 5. Mode & Research Switching (both pure toggle and compound turn modifiers)
  if (short && /^(?:enable|turn\s+on|enter|switch\s+to)\s+(?:grounded\s+)?research(?:\s+mode)?[.!?]*$/i.test(cleaned)) {
    return {
      handledDirectly: true,
      commands: [{ type: "set_research_mode", enabled: true }],
      statusFeedback: "Grounded Research mode enabled.",
    };
  }
  if (short && /^(?:disable|turn\s+off|exit)\s+(?:grounded\s+)?research(?:\s+mode)?[.!?]*$/i.test(cleaned)) {
    return {
      handledDirectly: true,
      commands: [{ type: "set_research_mode", enabled: false }],
      statusFeedback: "Grounded Research mode disabled.",
    };
  }

  const modeMatches: Array<{ mode: AnswerMode; label: string; pattern: RegExp }> = [
    {
      mode: "quick",
      label: "Quick",
      pattern: /\b(?:quick|brief|short)\s+mode\b|in\s+quick\s+mode/i,
    },
    {
      mode: "detailed",
      label: "Detailed",
      pattern: /\b(?:detailed|deep|in-depth|comprehensive)\s+mode\b|in\s+detailed\s+mode/i,
    },
    {
      mode: "beginner",
      label: "Beginner-Friendly",
      pattern: /\b(?:beginner(?:[\s-]+friendly)?|simple)\s+mode\b|in\s+beginner(?:[\s-]+friendly)?\s+mode/i,
    },
    {
      mode: "step_by_step",
      label: "Step-by-Step",
      pattern: /\b(?:step[\s-]+by[\s-]+step)\s+mode\b|in\s+step[\s-]+by[\s-]+step\s+mode/i,
    },
  ];

  let matchedMode: { mode: AnswerMode; label: string; pattern: RegExp } | null = null;
  for (const m of modeMatches) {
    if (m.pattern.test(lower)) {
      matchedMode = m;
      commands.push({ type: "set_answer_mode", mode: m.mode });
      break;
    }
  }

  let researchModified = false;
  if (/\b(?:using|in|with)\s+(?:grounded\s+)?research(?:\s+mode)?\b/i.test(lower)) {
    commands.push({ type: "set_research_mode", enabled: true });
    researchModified = true;
  }

  if (matchedMode && short && /^(?:switch\s+to|enable|set|use)?\s*(?:quick|brief|short|detailed|deep|comprehensive|beginner(?:[\s-]+friendly)?|simple|step[\s-]+by[\s-]+step)\s+mode[.!?]*$/i.test(cleaned)) {
    return {
      handledDirectly: true,
      commands,
      statusFeedback: `Switched answer mode to ${matchedMode.label}.`,
    };
  }

  if (commands.length > 0) {
    return {
      handledDirectly: false,
      commands,
      statusFeedback: matchedMode
        ? `Using ${matchedMode.label} mode`
        : researchModified
          ? "Using Grounded Research mode"
          : undefined,
    };
  }

  return { handledDirectly: false, commands: [] };
}
