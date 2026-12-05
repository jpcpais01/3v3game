/**
 * Hex board geometry (pointy-top, odd rows shifted right).
 * 5 columns x 6 rows. Team 0 owns rows 0-2 (near the bottom of the screen),
 * team 1 owns rows 3-5. The layout is point-symmetric, so the board looks
 * identical from both players' cameras.
 */
export const COLS = 5;
export const ROWS = 6;
export const TEAM_ROWS = 3;
export const HEX_SIZE = 0.98; // center to corner
export const HEX_W = Math.sqrt(3) * HEX_SIZE;
export const ROW_H = 1.5 * HEX_SIZE;

export function hexToWorld(col: number, row: number): { x: number; z: number } {
  const x = HEX_W * (col + (row & 1 ? 0.5 : 0) - (COLS - 0.5) / 2);
  const z = ROW_H * ((ROWS - 1) / 2 - row);
  return { x, z };
}

/** Local placement coords (row 0 = back row nearest your edge) -> canonical board cell. */
export function localToBoard(team: 0 | 1, col: number, localRow: number): { col: number; row: number } {
  if (team === 0) return { col, row: localRow };
  return { col: COLS - 1 - col, row: ROWS - 1 - localRow };
}

export const BOARD_HALF_W = (HEX_W * (COLS + 0.5)) / 2;
export const BOARD_HALF_D = (ROW_H * (ROWS - 1)) / 2 + HEX_SIZE;
