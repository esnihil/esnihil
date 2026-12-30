import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MODE = process.argv[2] || "apply";
const TOKEN = process.env.GITHUB_TOKEN;
const ISSUE_TITLE = (process.env.ISSUE_TITLE || "").trim().toLowerCase();
const ISSUE_NUMBER = process.env.ISSUE_NUMBER;
const RAW_PLAYER = (process.env.PLAYER || "unknown").trim();
const REPO = process.env.REPO || "esnihil/esnihil";
const OWNER = REPO.split("/")[0].toLowerCase();

const PLAYER = /^[a-zA-Z0-9-]+$/.test(RAW_PLAYER) ? RAW_PLAYER : "player";
const LABELS = ["A1", "A2", "A3", "B1", "B2", "B3", "C1", "C2", "C3"];
const WIN_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

const STATE_PATH = "game/state.json";
const README_PATH = "README.md";
const REPLY_FILE = path.join(os.tmpdir(), "ttt-reply.txt");
const START_MARKER = "<!-- TTT_START -->";
const END_MARKER = "<!-- TTT_END -->";

function defaultState() {
  return {
    board: ["", "", "", "", "", "", "", "", ""],
    turn: "X",
    status: "playing",
    winner: null,
    lastPlayer: null,
    scores: { X: 0, O: 0, draws: 0 },
    recent: [],
  };
}

function loadState() {
  if (!fs.existsSync(STATE_PATH)) return defaultState();
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
    if (!Array.isArray(parsed.board) || parsed.board.length !== 9) {
      return defaultState();
    }
    return parsed;
  } catch {
    return defaultState();
  }
}

function checkWinner(board) {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return board[a];
    }
  }
  return null;
}

function cellView(state, idx) {
  const val = state.board[idx];
  if (val === "X") return "❌";
  if (val === "O") return "⭕";
  if (state.status !== "playing") return "`·`";
  const url = `https://github.com/${REPO}/issues/new?title=ttt-move-${idx}&body=Just+click+%22Create%22+below+to+place+your+move+on+${LABELS[idx]}.`;
  return `[**\`${LABELS[idx]}\`**](${url})`;
}

function renderBoard(state) {
  const markIcon = state.turn === "X" ? "❌" : "⭕";
  let statusLine = "";

  if (state.status === "playing") {
    statusLine = `> \`STATUS:\` **Next turn: ${markIcon} (${state.turn})** — click any open square below to play *(updates in ~10s)*`;
  } else if (state.status === "won") {
    const winIcon = state.winner === "X" ? "❌" : "⭕";
    const resetUrl = `https://github.com/${REPO}/issues/new?title=ttt-reset&body=Just+click+%22Create%22+below+to+start+a+fresh+round.`;
    statusLine = `> \`STATUS:\` **🏆 ${winIcon} (${state.winner}) WINS!** — [**\`[ $ ./ttt --new-round ]\`**](${resetUrl})`;
  } else {
    const resetUrl = `https://github.com/${REPO}/issues/new?title=ttt-reset&body=Just+click+%22Create%22+below+to+start+a+fresh+round.`;
    statusLine = `> \`STATUS:\` **🤝 DRAW!** — [**\`[ $ ./ttt --new-round ]\`**](${resetUrl})`;
  }

  const rows = [
    `| ${cellView(state, 0)} | ${cellView(state, 1)} | ${cellView(state, 2)} |`,
    `| ${cellView(state, 3)} | ${cellView(state, 4)} | ${cellView(state, 5)} |`,
    `| ${cellView(state, 6)} | ${cellView(state, 7)} | ${cellView(state, 8)} |`,
  ];

  const logLines = state.recent.length
    ? state.recent.map((r) => `- \`@${r.player}\` ${r.text}`).join("\n")
    : "- *No moves yet — be the first to claim a square!*";

  return [
    statusLine,
    "",
    "| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp; |",
    "|:---:|:---:|:---:|",
    ...rows,
    "",
    `\`SCOREBOARD\` &nbsp; ❌ **X:** ${state.scores.X} &nbsp;·&nbsp; ⭕ **O:** ${state.scores.O} &nbsp;·&nbsp; 🤝 **Draws:** ${state.scores.draws}`,
    "",
    "**Recent terminal log:**",
    logLines,
  ].join("\n");
}

async function ghRequest(apiPath, method, body) {
  const res = await fetch(`https://api.github.com/repos/${REPO}${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub API ${method} ${apiPath} failed (${res.status}): ${errText}`);
  }
}

function applyMove() {
  const state = loadState();
  let changed = false;
  let reply = "";

  const moveMatch = ISSUE_TITLE.match(/^ttt-move-([0-8])$/);

  if (ISSUE_TITLE === "ttt-reset") {
    if (state.status === "playing" && PLAYER.toLowerCase() !== OWNER) {
      reply = `A match is still in progress! Finish the current board first (only \`@${OWNER}\` can reset mid-game).`;
    } else {
      state.board = ["", "", "", "", "", "", "", "", ""];
      state.turn = "X";
      state.status = "playing";
      state.winner = null;
      state.lastPlayer = null;
      state.recent.unshift({ player: PLAYER, text: "started a fresh round" });
      state.recent = state.recent.slice(0, 5);
      changed = true;
      reply = `Board cleared! A fresh round is now live on [the profile README](https://github.com/${OWNER}).`;
    }
  } else if (moveMatch) {
    const idx = Number(moveMatch[1]);
    if (state.status !== "playing") {
      reply = `That round is already over! Click **[ $ ./ttt --new-round ]** on [the profile](https://github.com/${OWNER}) to start a fresh game.`;
    } else if (state.board[idx] !== "") {
      reply = `Square **${LABELS[idx]}** is already taken! Head back to [the profile](https://github.com/${OWNER}) and pick an open square.`;
    } else if (
      state.lastPlayer &&
      state.lastPlayer.toLowerCase() === PLAYER.toLowerCase() &&
      PLAYER.toLowerCase() !== OWNER
    ) {
      reply = `You just played the last move! Wait for someone else to take a turn on [the profile](https://github.com/${OWNER}).`;
    } else {
      const mark = state.turn;
      const icon = mark === "X" ? "❌" : "⭕";
      state.board[idx] = mark;
      state.lastPlayer = PLAYER;

      const winner = checkWinner(state.board);
      if (winner) {
        state.status = "won";
        state.winner = winner;
        state.scores[winner] += 1;
        state.recent.unshift({
          player: PLAYER,
          text: `placed ${icon} at **${LABELS[idx]}** — 🏆 **${winner} won!**`,
        });
        reply = `Move accepted: ${icon} at **${LABELS[idx]}** — and you just won the round! Check the updated board on [the profile](https://github.com/${OWNER}).`;
      } else if (state.board.every((c) => c !== "")) {
        state.status = "draw";
        state.scores.draws += 1;
        state.recent.unshift({
          player: PLAYER,
          text: `placed ${icon} at **${LABELS[idx]}** — 🤝 **Draw!**`,
        });
        reply = `Move accepted: ${icon} at **${LABELS[idx]}** — it's a draw! Check [the profile](https://github.com/${OWNER}) to start a new round.`;
      } else {
        state.turn = mark === "X" ? "O" : "X";
        state.recent.unshift({
          player: PLAYER,
          text: `placed ${icon} at **${LABELS[idx]}**`,
        });
        reply = `Move accepted! You placed ${icon} at **${LABELS[idx]}**. Head back to [the profile](https://github.com/${OWNER}) to see the updated board.`;
      }
      state.recent = state.recent.slice(0, 5);
      changed = true;
    }
  } else {
    reply = `Unknown game command. Click any open square on [the profile README](https://github.com/${OWNER}) to play.`;
  }

  if (changed) {
    fs.mkdirSync("game", { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + "\n", "utf8");

    const readme = fs.readFileSync(README_PATH, "utf8");
    const startIdx = readme.indexOf(START_MARKER);
    const endIdx = readme.indexOf(END_MARKER);
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
      throw new Error("README.md is missing valid TTT_START / TTT_END markers.");
    }
    const updated =
      readme.slice(0, startIdx + START_MARKER.length) +
      "\n" +
      renderBoard(state) +
      "\n" +
      readme.slice(endIdx);
    fs.writeFileSync(README_PATH, updated, "utf8");
  }

  fs.writeFileSync(REPLY_FILE, reply, "utf8");
}

async function finishIssue() {
  if (!TOKEN || !ISSUE_NUMBER) return;
  const reply = fs.existsSync(REPLY_FILE)
    ? fs.readFileSync(REPLY_FILE, "utf8").trim()
    : `Move processed! Check [the profile](https://github.com/${OWNER}).`;

  await ghRequest(`/issues/${ISSUE_NUMBER}/comments`, "POST", { body: reply });
  await ghRequest(`/issues/${ISSUE_NUMBER}`, "PATCH", {
    state: "closed",
    state_reason: "completed",
  });
}

async function main() {
  if (MODE === "apply") {
    applyMove();
  } else if (MODE === "finish") {
    await finishIssue();
  } else if (MODE === "render-initial") {
    process.stdout.write(renderBoard(defaultState()));
  } else {
    throw new Error(`Unknown mode: ${MODE}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
