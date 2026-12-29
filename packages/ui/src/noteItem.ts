/** What an address of a page of the notes names: the page, by its path, and it may end in which to-do on it to bring into
 * view (`Plan#3f2a9c:0`, from the todo list; the notes module's `taskRef`). A file made elsewhere may have a `#` in its
 * name too (`C# notes`), so only an ending of that shape is a to-do: anything else is all the page's name. */
export function atTodo(item: string): { page: string; todo: string | null } {
  const found = /^(.+)#([0-9a-f]+:\d+)$/s.exec(item);
  return found ? { page: found[1], todo: found[2] } : { page: item, todo: null };
}
