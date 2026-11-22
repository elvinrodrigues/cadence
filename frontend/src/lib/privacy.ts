// Blocks and tasks in a private category show only the category name outside their edit screens.
export interface MaybePrivate {
  title: string;
  category_private?: boolean | null;
  category_name?: string | null;
}

export function displayTitle(item: MaybePrivate): string {
  return item.category_private ? item.category_name || 'Private' : item.title;
}
