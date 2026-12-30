/** The most of `list`, from its start, that `fits`; found by halves, as there may be thousands. For a job that writes its
 * run's request from what the user has, and must keep within what a run takes (`MAX_GOAL`). */
export function most<T>(list: readonly T[], fits: (some: readonly T[]) => boolean): readonly T[] {
  if (fits(list)) return list;
  let fit = 0, over = list.length;
  while (over - fit > 1) {
    const half = (fit + over) >> 1;
    if (fits(list.slice(0, half))) fit = half; else over = half;
  }
  return list.slice(0, fit);
}
