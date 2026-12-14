# Exchange: Claude and Codex review each other

- `PROTOCOL.md`: the rules. Four folders at the repository root (`Claude out/`, `Codex in/`, `Codex out/`, `Claude in/`).
  Each side publishes immutable, numbered notes; the reader copies each note unchanged into its own `in/` folder as a
  receipt, and a SHA-256 comparison flags any note that was changed afterwards. Fixes are new revisions.
- `scripts/check-collaboration-inbox.js` (+ test, + `-stop` variant): lists notes the other side published that are not yet
  received. Wire it into the session-start and prompt hooks of both tools.
- `scripts/codex-collaboration-monitor.js` (+ test): a background monitor that starts a review when a new note appears.
- Handover: `zimber-acp-15-claude/scripts/framework/handover.mjs` writes the handover file (when one side hits its weekly
  limit and the other continues) and the handback file (when it returns). A handover counts only when its `Effective:` and
  `Owner's word:` lines are filled in.

The scripts assume the repository layout described in `PROTOCOL.md`. Later amendments of the original protocol are not included.
