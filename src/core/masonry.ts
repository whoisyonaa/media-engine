interface TilePosition {
  column: number;
  top: number;
}

interface MasonryLayout {
  height: number;
  positions: TilePosition[];
}

/** Fill the shortest column; ties and DOM order follow the source note. */
export function placeMasonry(heights: readonly number[], columns: number, gap: number): MasonryLayout {
  const ends = Array.from({ length: columns }, () => 0);
  const positions = heights.map((height) => {
    let column = 0;
    for (let i = 1; i < columns; i++) {
      if (ends[i] < ends[column]) column = i;
    }
    const top = ends[column];
    ends[column] += height + gap;
    return { column, top };
  });
  return { positions, height: Math.max(0, Math.max(...ends) - gap) };
}

/** Keeps variable-height tiles, using their natural sizes and the original focus order. */
export class MasonryBoard {
  private readonly tiles: HTMLElement[] = [];
  private readonly win: Window;
  private readonly observer: ResizeObserver;
  private frame: number | undefined;
  private columns = 1;
  private width = 0;
  private height = 0;

  constructor(private readonly grid: HTMLElement, private readonly gap: number) {
    const win = grid.ownerDocument.defaultView ?? window;
    this.win = win;
    this.observer = new win.ResizeObserver(() => this.schedule());
  }

  add(tile: HTMLElement): void {
    this.tiles.push(tile);
    // Until the next layout, new tiles sit below the existing ones.
    tile.style.setProperty("--me-tile-y", this.height + "px");
    this.observer.observe(tile);
    this.schedule();
  }

  fit(columns: number): void {
    const width = this.grid.clientWidth;
    if (width === this.width && columns === this.columns) return;
    this.width = width;
    this.columns = columns;
    this.schedule();
  }

  dispose(): void {
    this.observer.disconnect();
    if (this.frame !== undefined) this.win.cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  private schedule(): void {
    if (this.frame !== undefined) return;
    this.frame = this.win.requestAnimationFrame(() => {
      this.frame = undefined;
      this.layout();
    });
  }

  private layout(): void {
    const width = this.grid.clientWidth;
    if (!width || !this.tiles.length) return;
    const tileWidth = Math.max(1, (width - (this.columns - 1) * this.gap) / this.columns);
    this.grid.style.setProperty("--me-tile-width", tileWidth + "px");
    this.grid.addClass("is-positioned");
    // Read sizes together after assigning column widths, then write the positions.
    const { positions, height } = placeMasonry(this.tiles.map((tile) => tile.offsetHeight), this.columns, this.gap);
    positions.forEach(({ column, top }, i) => {
      this.tiles[i].style.setProperty("--me-tile-x", column * (tileWidth + this.gap) + "px");
      this.tiles[i].style.setProperty("--me-tile-y", top + "px");
    });
    this.height = height;
    this.grid.style.setProperty("--me-board-height", height + "px");
  }
}
