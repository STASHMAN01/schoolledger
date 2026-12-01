// Bulk profile photos (docs/PLAN.md "Claude connector", step 5): match
// photo file names like "Thandi Mokoena.jpg", "mokoena_thandi (2).png" or
// "Thandi.jpg" to children. Never guesses: a name that fits more than one
// child is left for the person to choose.

export type PhotoChild = { id: string; firstName: string; lastName: string };

/** Lower-case words from a file name, without the extension, digits or separators. */
export function fileNameWords(fileName: string): string[] {
  const base = fileName.replace(/^.*[\\/]/, "").replace(/\.[a-z0-9]+$/i, "");
  return base
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 2);
}

function nameWords(name: string): string[] {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 2);
}

/**
 * The child a photo is for, or null with the reason. Full name (first +
 * surname, any order) wins; a first name or surname alone only counts if
 * exactly one child has it.
 */
export function matchPhotoToChild(
  fileName: string,
  children: PhotoChild[]
): { childId: string; how: "full name" | "first name only" | "surname only" } | { childId: null; reason: string } {
  const words = new Set(fileNameWords(fileName));
  if (words.size === 0) return { childId: null, reason: "No name in the file name" };
  const has = (name: string) => {
    const parts = nameWords(name);
    return parts.length > 0 && parts.every((p) => words.has(p));
  };

  const full = children.filter((c) => has(c.firstName) && has(c.lastName));
  if (full.length === 1) return { childId: full[0].id, how: "full name" };
  if (full.length > 1) return { childId: null, reason: `${full.length} children have this name` };

  const first = children.filter((c) => has(c.firstName));
  const last = children.filter((c) => has(c.lastName));
  if (first.length === 1 && last.length === 0) return { childId: first[0].id, how: "first name only" };
  if (last.length === 1 && first.length === 0) return { childId: last[0].id, how: "surname only" };
  if (first.length + last.length > 1) return { childId: null, reason: "Fits more than one child" };
  return { childId: null, reason: "No child with this name" };
}
