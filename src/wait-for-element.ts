/**
 * Waits for an element with the given id to exist in a (shadow) root.
 *
 * Lit commits a render asynchronously. Awaiting `updateComplete` once after a
 * state change is not a guarantee that the freshly rendered DOM is present
 * (e.g. when the update that owns the change has already resolved), so a
 * single lookup can return null. This helper re-checks after each render
 * cycle, up to `maxAttempts` times, before giving up.
 *
 * Between attempts the helper also yields to a macrotask. `updateComplete`
 * can resolve immediately when no update is pending, so without this yield
 * all attempts could run inside one microtask chain and never give Lit's
 * scheduled render a chance to commit.
 *
 * @param getRoot - Returns the root to search (typically `this.shadowRoot`).
 * @param id - Element id to look up.
 * @param awaitRender - Resolves once a render cycle has completed.
 * @param maxAttempts - Maximum number of lookups before returning null.
 * @returns The element, or null if it never appeared.
 */
export async function waitForElementById(
  getRoot: () => ParentNode | null | undefined,
  id: string,
  awaitRender: () => Promise<unknown>,
  maxAttempts = 10
): Promise<HTMLElement | null> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const element = getRoot()?.querySelector<HTMLElement>(`[id="${id}"]`) ?? null;
    if (element) {
      return element;
    }
    await awaitRender();
    // Yield to a macrotask so a scheduled Lit render can commit before the
    // next lookup, even when awaitRender resolved immediately.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return null;
}
