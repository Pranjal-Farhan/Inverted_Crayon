/**
 * The prerecorded Criss-Cross (tic-tac-toe) games the loading animation plays — see
 * src/components/brand/CrayonLoader.tsx. Two crayons take turns on a 3x3 grid: pink draws the X
 * and goes first, lime draws the O.
 *
 * A game is nothing but the cells in the order they were played. Whether it was won, by whom, and
 * along which line is worked out from the moves (analyzeGame), so a game's data can never claim an
 * outcome it doesn't have. The cells are numbered
 *
 *     0 1 2
 *     3 4 5
 *     6 7 8
 */

export type Cell = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type Player = "X" | "O";
export type Line = readonly [Cell, Cell, Cell];

export const LINES: readonly Line[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export type CrayonGame = {
  id: string;
  /** Cells in the order played. Move 0 is X's (pink), move 1 is O's (lime), and so on. */
  moves: readonly Cell[];
  /** Extra thinking time (ms) before a move, by move number — a long look before the move that settles it. */
  pauses?: Readonly<Record<number, number>>;
};

export type GameResult =
  | { ok: true; winner: Player | null; line: Line | null; draw: boolean }
  | { ok: false; error: string };

/** Who owns each cell after `moves` have been played ("" = empty). */
export function boardAfter(moves: readonly Cell[]): ("X" | "O" | "")[] {
  const board: ("X" | "O" | "")[] = Array(9).fill("");
  moves.forEach((cell, i) => {
    board[cell] = i % 2 === 0 ? "X" : "O";
  });
  return board;
}

/** The line a player has just completed, if any. */
export function completedLine(board: readonly ("X" | "O" | "")[], player: Player): Line | null {
  return LINES.find((line) => line.every((c) => board[c] === player)) ?? null;
}

/**
 * Checks that `game` is a legal game that has been played to its end, and says how it ended: a
 * legal game takes turns starting with X, never plays a cell twice, never carries on after a line is
 * complete, and stops exactly when someone completes a line or the grid is full.
 */
export function analyzeGame(game: CrayonGame): GameResult {
  const { moves } = game;
  const seen = new Set<number>();
  for (let i = 0; i < moves.length; i++) {
    const cell = moves[i];
    if (!Number.isInteger(cell) || cell < 0 || cell > 8) return { ok: false, error: `move ${i + 1} is not a cell` };
    if (seen.has(cell)) return { ok: false, error: `move ${i + 1} plays cell ${cell} again` };
    seen.add(cell);

    const player: Player = i % 2 === 0 ? "X" : "O";
    const line = completedLine(boardAfter(moves.slice(0, i + 1)), player);
    const last = i === moves.length - 1;
    if (line && !last) return { ok: false, error: `${player} had already won at move ${i + 1}` };
    if (line) return { ok: true, winner: player, line, draw: false };
  }
  if (moves.length !== 9) return { ok: false, error: `unfinished: ${moves.length} moves and nobody has won` };
  return { ok: true, winner: null, line: null, draw: true };
}

/**
 * The games. Each is a game two careful players could actually have played — every move that has to
 * block does, and a player who can win, wins — apart from the one slip that decides `lime-trap`. They
 * differ in how they open (a corner, the centre, an edge), how they end (each of pink and lime wins one
 * or more, one is a draw), along which line, and in length (6 to 9 moves), so back-to-back loading
 * scenes don't look alike even in their first few moves.
 *
 *  - pink-fork:     pink takes a corner, lime the centre. Pink's second corner forces lime to block and then
 *                   forks it — two threats at once. Pink wins on the bottom row. (7 moves)
 *  - lime-comeback: pink takes the centre and looks to be ahead, but lime blocks twice and its second block
 *                   makes a fork of its own. Lime wins the right column. (8 moves)
 *  - cats-game:     every move makes a threat or blocks one — five blocks in a row — and the grid fills up with
 *                   no line. A draw. (9 moves)
 *  - lime-trap:     both build a line; pink builds its own instead of blocking lime's. Lime wins the top row. (6 moves)
 */
export const CRAYON_GAMES: readonly CrayonGame[] = [
  { id: "pink-fork", moves: [0, 4, 8, 2, 6, 3, 7], pauses: { 6: 240 } },
  { id: "lime-comeback", moves: [4, 0, 3, 5, 6, 2, 1, 8], pauses: { 5: 150, 7: 220 } },
  { id: "cats-game", moves: [1, 6, 4, 7, 8, 0, 3, 5, 2], pauses: { 8: 200 } },
  { id: "lime-trap", moves: [6, 2, 5, 1, 8, 0], pauses: { 4: 320, 5: 160 } },
];

// ---- timeline (all in ms from the moment the board starts to be drawn) ----

export const PACE = {
  /** The four grid lines: each takes GRID_LINE_MS to draw, one starting GRID_STAGGER_MS after the last. */
  GRID_LINE_MS: 260,
  GRID_STAGGER_MS: 110,
  /** When the first mark starts (the grid is done by then). */
  FIRST_MOVE_AT: 760,
  /** From the start of one move to the start of the next. */
  MOVE_MS: 520,
  /** An X is two strokes (with the crayon lifted for X_STROKE_GAP_MS between them), an O is one. */
  X_STROKE_MS: 170,
  X_STROKE_GAP_MS: 60,
  O_STROKE_MS: 320,
  /** Between the last mark and the ending (the line through the winning three, or the scribble over a draw). */
  FINISH_GAP_MS: 200,
  STRIKE_MS: 420,
  SCRIBBLE_MS: 640,
  /** The stars and the winner's name pop in this long after the ending starts. */
  CELEBRATE_DELAY_MS: 330,
  /** The finished board stays up this long, then fades for FADE_MS before the next game starts. */
  HOLD_MS: 1700,
  FADE_MS: 360,
} as const;

export type TimedStroke = { start: number; duration: number };

export type GameTimeline = {
  /** One entry per grid line (two vertical, two horizontal). */
  grid: TimedStroke[];
  /** One entry per move; `strokes` is two for an X and one for an O. */
  marks: { move: number; cell: Cell; player: Player; strokes: TimedStroke[]; start: number; end: number }[];
  /** When the ending starts, and how long it takes. */
  finish: { start: number; duration: number };
  /** When the winner's name / the result is shown (the ending's start plus CELEBRATE_DELAY_MS). */
  resultAt: number;
  /** The finished board has been up for HOLD_MS. */
  holdEnd: number;
  /** Everything is over, faded out, and the next game may start. */
  total: number;
};

export function buildTimeline(game: CrayonGame): GameTimeline {
  const result = analyzeGame(game);
  const won = result.ok && result.winner !== null;

  const grid = Array.from({ length: 4 }, (_, i) => ({ start: i * PACE.GRID_STAGGER_MS, duration: PACE.GRID_LINE_MS }));

  let clock = PACE.FIRST_MOVE_AT;
  const marks: GameTimeline["marks"] = game.moves.map((cell, move) => {
    clock += game.pauses?.[move] ?? 0;
    const player: Player = move % 2 === 0 ? "X" : "O";
    const strokes: TimedStroke[] =
      player === "X"
        ? [
            { start: clock, duration: PACE.X_STROKE_MS },
            { start: clock + PACE.X_STROKE_MS + PACE.X_STROKE_GAP_MS, duration: PACE.X_STROKE_MS },
          ]
        : [{ start: clock, duration: PACE.O_STROKE_MS }];
    const end = Math.max(...strokes.map((s) => s.start + s.duration));
    const entry = { move, cell, player, strokes, start: clock, end };
    clock += PACE.MOVE_MS;
    return entry;
  });

  const lastEnd = marks.length ? marks[marks.length - 1].end : PACE.FIRST_MOVE_AT;
  const finishStart = lastEnd + PACE.FINISH_GAP_MS;
  const finishDuration = won ? PACE.STRIKE_MS : PACE.SCRIBBLE_MS;
  const resultAt = finishStart + PACE.CELEBRATE_DELAY_MS;
  const holdEnd = Math.max(finishStart + finishDuration, resultAt + 400) + PACE.HOLD_MS;

  return {
    grid,
    marks,
    finish: { start: finishStart, duration: finishDuration },
    resultAt,
    holdEnd,
    total: holdEnd + PACE.FADE_MS,
  };
}
