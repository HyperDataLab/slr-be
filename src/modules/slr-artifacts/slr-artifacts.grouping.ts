import { normalizeLabel } from './slr-artifacts.utils.js';

/** Groups items by a normalized label, keeping the first spelling seen as the display label. */
export class LabelGroups<T> {
  private readonly groups = new Map<string, { label: string; items: T[] }>();

  add(label: string, item: T): void {
    const key = normalizeLabel(label);
    const group = this.groups.get(key) ?? { label: label.trim(), items: [] };
    group.items.push(item);
    this.groups.set(key, group);
  }

  entries(): Array<{ key: string; label: string; items: T[] }> {
    return [...this.groups].map(([key, group]) => ({ key, ...group })).sort((left, right) => left.key.localeCompare(right.key));
  }
}
