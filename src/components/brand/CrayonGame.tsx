"use client";

import { useId, useState, type CSSProperties } from "react";
import { analyzeGame, buildTimeline, PACE, type Cell, type Line } from "@/lib/crayon-games";
import { sceneElapsed, type Scene } from "@/lib/crayon-scene";

/**
 * A game of Criss-Cross played in crayon, start to finish, on its own — the picture inside
 * CrayonLoader. Pink draws the X and goes first, lime draws the O. The grid, the marks, the line
 * through the winning three (or the scribble over a draw) and the little stars are all crayon
 * strokes, drawn on one after another.
 *
 * It is a recording, not a simulation: every stroke is an SVG path with pathLength=1 whose dash
 * offset a CSS animation slides from 1 to 0 (globals.css, `.cg-stroke`), and the only thing that
 * differs from stroke to stroke is when it starts and how long it takes (`--d` / `--t`, set inline
 * from the game's timeline in src/lib/crayon-games.ts). So it runs with no script at all once drawn
 * to the page, and a loader that joins a game that is already under way just starts every
 * animation that much further in (`seek`, applied as a negative delay).
 */

type Size = "page" | "inline" | "mini";

const PINK = "var(--color-ic-pink)";
const LIME = "var(--color-ic-lime)";
const CHALK = "var(--color-ic-white)";
/** The crayon that draws the ending — a third colour, so the line through a win never blends into the marks it crosses. */
const JUDGE = "var(--color-ic-cyan)";
const GOLD = "var(--color-ic-yellow)";

const CELL = 80;
const centerOf = (cell: Cell) => ({ x: (cell % 3) * CELL + CELL / 2, y: Math.floor(cell / 3) * CELL + CELL / 2 });

// ---- the grid: four lines, each gone over a second time more lightly, a little off true like a hand would ----
const GRID = [
  "M79,-8 C82,50 77,112 81,168 C84,208 80,232 82,250",
  "M162,-6 C159,58 164,118 160,176 C157,212 162,234 160,248",
  "M-8,81 C52,78 114,84 170,80 C208,77 234,83 250,80",
  "M-6,161 C56,164 116,158 172,162 C210,165 236,159 248,161",
];
const GRID_AGAIN = [
  "M83,4 C80,60 84,120 79,178 C77,206 83,226 81,240",
  "M158,2 C161,66 157,128 162,186 C164,214 159,228 161,242",
  "M2,78 C60,82 118,77 176,83 C212,86 232,80 244,82",
  "M4,164 C62,160 122,165 178,159 C214,156 234,163 242,160",
];

// ---- the marks, drawn around (0,0) and placed in their cell: two ways to draw each ----
const X_SHAPES = [
  ["M-23,-22 C-9,-9 8,9 23,23", "M22,-23 C9,-8 -8,8 -22,23"],
  ["M-22,-24 Q1,1 24,21", "M24,-20 Q0,-1 -23,24"],
];
// An O is one loop that overshoots where it began, the way a quickly drawn one does.
const O_SHAPES = [
  "M5,-24 C-13,-27 -28,-13 -26,6 C-24,25 -5,31 11,27 C29,23 33,0 25,-14 C19,-25 7,-28 -3,-23",
  "M-26,-3 C-26,-21 -7,-31 12,-26 C31,-21 35,4 23,20 C11,35 -18,33 -27,14 C-31,5 -27,-8 -21,-14",
];

const STAR = "M0,-11 L3.4,-3.6 L11,-3.4 L5.2,1.8 L7,9.6 L0,5.4 L-7,9.6 L-5.2,1.8 L-11,-3.4 L-3.4,-3.6 Z";
/** Where the winner's stars pop up around the board: position, size, and whether the winner's colour or gold. */
const STARS = [
  { x: -14, y: -12, s: 1.2, own: false },
  { x: 255, y: -10, s: 1.0, own: true },
  { x: 260, y: 238, s: 1.25, own: false },
  { x: -16, y: 240, s: 0.95, own: true },
];
/** The scribble over a draw: back and forth down the board. */
const SCRIBBLE = "M-12,24 L252,44 L-10,86 L254,104 L-12,146 L252,164 L-10,206 L254,224";

function hash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  return h >>> 0;
}

/** A mark's own little differences — which way it is drawn, how it sits and leans — fixed by game and move. */
function jitter(seed: string) {
  const h = hash(seed);
  const part = (shift: number) => ((h >>> shift) & 255) / 255;
  return { variant: h & 1, rotate: (part(8) - 0.5) * 13, dx: (part(16) - 0.5) * 7, dy: (part(24) - 0.5) * 7, scale: 0.95 + part(4) * 0.1 };
}

/** The line through the winning three, running a little past each end and bowed a touch. */
function strikePath(line: Line): string {
  const a = centerOf(line[0]);
  const b = centerOf(line[2]);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const reach = 34;
  const x0 = a.x - ux * reach;
  const y0 = a.y - uy * reach;
  const x1 = b.x + ux * reach;
  const y1 = b.y + uy * reach;
  const bowX = (x0 + x1) / 2 - uy * 7;
  const bowY = (y0 + y1) / 2 + ux * 7;
  const f = (n: number) => n.toFixed(1);
  return `M${f(x0)},${f(y0)} Q${f(bowX)},${f(bowY)} ${f(x1)},${f(y1)}`;
}

function timing(start: number, duration: number, seek: number): CSSProperties {
  return { "--d": `${Math.round(start - seek)}ms`, "--t": `${duration}ms` } as CSSProperties;
}

function Stroke({
  d,
  width,
  color,
  start,
  duration,
  seek,
  faint = false,
  shift,
}: {
  d: string;
  width: number;
  color: string;
  start: number;
  duration: number;
  seek: number;
  /** The lighter second pass over a line. */
  faint?: boolean;
  shift?: string;
}) {
  return (
    <path
      d={d}
      pathLength={1}
      className="cg-stroke"
      stroke={color}
      strokeWidth={width}
      strokeOpacity={faint ? 0.5 : 1}
      transform={shift}
      style={timing(start, duration, seek)}
    />
  );
}

export function CrayonGame({
  scene,
  size,
  caption,
}: {
  scene: Scene;
  size: Size;
  /** The words under the board ("Loading"); null for none. */
  caption: string | null;
}) {
  const filterId = `cg-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  // Where the game has got to when this board first appears: 0 for a new game (its clock only starts once
  // the loader shows, so this is negative until then), further in for a game joined part-way through.
  const [seek] = useState(() => sceneElapsed(scene));

  const { game } = scene;
  const result = analyzeGame(game);
  const winner = result.ok ? result.winner : null;
  const line = result.ok ? result.line : null;
  const timeline = buildTimeline(game);

  const mini = size === "mini";
  const detail = !mini; // the second passes, the stars and the crayon texture are lost at a button's size
  // Strokes are thicker on a tiny board so they still read.
  const w = mini ? 2.3 : 1;

  const ownColor = winner === "X" ? PINK : winner === "O" ? LIME : GOLD;
  const resultText = winner === "X" ? "Pink wins!" : winner === "O" ? "Lime wins!" : "It’s a draw!";
  const cheerAt = timeline.finish.start + PACE.STRIKE_MS * 0.55;

  const Root = mini ? "span" : "div";
  return (
    <Root
      className={`cg-board ${
        size === "page"
          ? "flex w-[min(66vw,290px)] flex-col items-center"
          : size === "inline"
            ? "flex w-[148px] flex-col items-center"
            : "inline-block h-[22px] w-[22px] align-middle"
      }`}
      style={timing(timeline.holdEnd, PACE.FADE_MS, seek)}
      data-game={game.id}
    >
      <svg
        viewBox={mini ? "-6 -6 252 252" : "-34 -34 308 308"}
        className="block h-auto w-full overflow-visible"
        aria-hidden="true"
        focusable="false"
      >
        {detail && (
          <defs>
            {/* Waxy crayon on paper: the edges wobble a little, and the paper's grain shows through the colour. */}
            <filter id={filterId} x="-12%" y="-12%" width="124%" height="124%" colorInterpolationFilters="sRGB">
              <feTurbulence type="fractalNoise" baseFrequency="0.035 0.09" numOctaves="2" seed="7" result="warp" />
              <feDisplacementMap in="SourceGraphic" in2="warp" scale="5" xChannelSelector="R" yChannelSelector="G" result="wobbly" />
              <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="1" seed="3" result="grain" />
              <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -3.2 2.65" result="paper" />
              <feComposite in="wobbly" in2="paper" operator="in" />
            </filter>
          </defs>
        )}
        <g filter={detail ? `url(#${filterId})` : undefined} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* the grid */}
          {GRID.map((d, i) => (
            <g key={i}>
              <Stroke d={d} width={7 * w} color={CHALK} start={timeline.grid[i].start} duration={timeline.grid[i].duration} seek={seek} />
              {detail && (
                <Stroke
                  d={GRID_AGAIN[i]}
                  width={3.2}
                  color={CHALK}
                  faint
                  start={timeline.grid[i].start + 45}
                  duration={timeline.grid[i].duration}
                  seek={seek}
                />
              )}
            </g>
          ))}

          {/* the marks, in the order they were played */}
          {timeline.marks.map((mark) => {
            const { x, y } = centerOf(mark.cell);
            const j = jitter(`${game.id}:${mark.move}`);
            const winning = line !== null && (line as readonly Cell[]).includes(mark.cell);
            const color = mark.player === "X" ? PINK : LIME;
            const shapes = mark.player === "X" ? X_SHAPES[j.variant] : [O_SHAPES[j.variant]];
            return (
              <g key={mark.move} transform={`translate(${(x + j.dx).toFixed(1)} ${(y + j.dy).toFixed(1)}) rotate(${j.rotate.toFixed(1)}) scale(${j.scale.toFixed(3)})`}>
                <g className={winning ? "cg-cheer" : undefined} style={winning ? timing(cheerAt, 620, seek) : undefined}>
                  {shapes.map((d, k) => (
                    <g key={k}>
                      <Stroke d={d} width={9.5 * w} color={color} start={mark.strokes[k].start} duration={mark.strokes[k].duration} seek={seek} />
                      {detail && (
                        <Stroke
                          d={d}
                          width={3.4}
                          color={color}
                          faint
                          shift="translate(2.6 -2.2)"
                          start={mark.strokes[k].start + 25}
                          duration={mark.strokes[k].duration}
                          seek={seek}
                        />
                      )}
                    </g>
                  ))}
                </g>
              </g>
            );
          })}

          {/* the ending: a line through the winning three — or a scribble over a draw — and the stars */}
          <g className="cg-finish">
            {line ? (
              <>
                <Stroke d={strikePath(line)} width={13 * w} color={JUDGE} start={timeline.finish.start} duration={timeline.finish.duration} seek={seek} />
                {detail && (
                  <Stroke
                    d={strikePath(line)}
                    width={4.4}
                    color={CHALK}
                    faint
                    shift="translate(2.4 -2.6)"
                    start={timeline.finish.start + 50}
                    duration={timeline.finish.duration}
                    seek={seek}
                  />
                )}
              </>
            ) : (
              <Stroke d={SCRIBBLE} width={8.5 * w} color={JUDGE} start={timeline.finish.start} duration={timeline.finish.duration} seek={seek} />
            )}
            {detail &&
              line &&
              STARS.map((star, i) => (
                <g key={i} transform={`translate(${star.x} ${star.y}) scale(${star.s})`}>
                  <g className="cg-pop" style={timing(timeline.resultAt - 40 + i * 90, 460, seek)}>
                    <Stroke
                      d={STAR}
                      width={2.6}
                      color={star.own ? ownColor : GOLD}
                      start={timeline.resultAt - 40 + i * 90}
                      duration={300}
                      seek={seek}
                    />
                  </g>
                </g>
              ))}
          </g>
        </g>
      </svg>

      {caption && !mini && (
        <p
          aria-hidden="true"
          className={`cg-cap font-scrawl mt-2 ${size === "page" ? "text-[22px]" : "text-[16px]"}`}
        >
          <span className="cg-cap-wait" style={timing(timeline.resultAt - 120, 200, seek)}>
            {caption}
            <i className="cg-dot not-italic">.</i>
            <i className="cg-dot not-italic">.</i>
            <i className="cg-dot not-italic">.</i>
          </span>
          <span className="cg-cap-result" style={{ ...timing(timeline.resultAt, 300, seek), color: ownColor }}>
            {resultText}
          </span>
        </p>
      )}
    </Root>
  );
}

